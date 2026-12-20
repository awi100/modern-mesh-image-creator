import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseNeedsKit, normalizeTitle, isPosSource } from "@/lib/shopify";
import { isDraftOriginatedSource } from "@/lib/order-kind";
import { lockOrder, lockDesigns, lockSupplies } from "@/lib/order-lock";
import { deductKits, lockKitGroups } from "@/lib/kit-group";
import { drawFrom } from "@/lib/stock-draw";
import { deductSupplies } from "@/lib/supply-draw";
import { labelStockChange, orderNote } from "@/lib/stock-log";
import { resolveSupply, supplyNameMap } from "@/lib/supply-match";
import { designNameIndex, resolveDesign } from "@/lib/design-match";
import { buildBundleMap, expandBundle, type BundleData } from "@/lib/bundles";
import { isMysteryBagTitle } from "@/lib/mystery-bag";
import crypto from "crypto";

// Shopify webhook payload types
interface ShopifyLineItem {
  id: number;
  title: string;
  variant_title: string | null;
  quantity: number;
  // Original quantity minus refunded/removed units. Shopify omits it on older
  // API versions, hence optional — we fall back to `quantity`.
  current_quantity?: number | null;
  product_id: number;
}

interface ShopifyFulfillment {
  id: number;
  order_id: number;
  status: string;
  line_items: ShopifyLineItem[];
}

interface ShopifyWebhookPayload {
  id: number; // Order ID
  name: string; // Order number like "#1001"
  admin_graphql_api_id: string; // "gid://shopify/Order/123"
  source_name?: string | null; // "pos" = Point of Sale, "web"/checkout = online
  created_at?: string | null; // real order-placed date
  cancelled_at?: string | null;
  financial_status?: string | null; // "refunded" | "voided" | "paid" | ...
  current_total_price?: string | null;
  total_price?: string | null;
  billing_address?: {
    name?: string;
  };
  fulfillments: ShopifyFulfillment[];
  line_items: ShopifyLineItem[];
}

// Mirror of isIgnorableOrder (lib/shopify) for the REST-shaped webhook payload:
// cancelled, fully refunded/voided, or $0 total orders must be ignored so the
// webhook never deducts inventory the rest of the system skips.
//
// The $0 exemption for draft-originated orders that lib/shopify makes is NOT
// repeated here, because this route defers every draft-originated order to sync
// before reaching this check (see below). Keeping the exemption out means a
// hand-built $0 order can only ever be processed down the one path that
// classifies it.
function isIgnorableWebhookOrder(p: ShopifyWebhookPayload): boolean {
  if (p.cancelled_at) return true;
  const fin = (p.financial_status || "").toLowerCase();
  if (fin === "refunded" || fin === "voided") return true;
  const totalStr = p.current_total_price ?? p.total_price;
  if (totalStr !== undefined && totalStr !== null && parseFloat(totalStr) === 0) return true;
  return false;
}

// Verify Shopify webhook HMAC signature
function verifyWebhook(rawBody: string, hmacHeader: string): boolean {
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET;
  if (!secret) {
    console.error("SHOPIFY_WEBHOOK_SECRET not configured");
    return false;
  }

  const hash = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("base64");

  const expected = Buffer.from(hash, "utf8");
  const provided = Buffer.from(hmacHeader, "utf8");
  // timingSafeEqual throws if lengths differ — guard so a malformed header
  // rejects cleanly instead of throwing.
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

// POST - Handle Shopify fulfillment webhook
// This is called by Shopify when an order is fulfilled
export async function POST(request: NextRequest) {
  try {
    // Get raw body for HMAC verification
    const rawBody = await request.text();
    const hmacHeader = request.headers.get("x-shopify-hmac-sha256");

    // Verify webhook authenticity
    if (!hmacHeader || !verifyWebhook(rawBody, hmacHeader)) {
      console.error("Webhook verification failed");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Parse the webhook payload
    const payload: ShopifyWebhookPayload = JSON.parse(rawBody);

    // Orders that originated from a draft order are handled through the draft
    // flow + sync (which reconciles drafts already fulfilled in-app so they
    // aren't deducted twice, and classifies why the order exists). Defer them
    // to sync rather than deduct here.
    //
    // Checked BEFORE the ignorable test: a hand-built donation or replacement
    // is $0 on purpose, so the test below would report it as a refunded ghost
    // and hide the real reason it was skipped here.
    if (isDraftOriginatedSource(payload.source_name)) {
      return NextResponse.json({ message: "Draft-originated order — deferred to sync" });
    }

    // Ignore cancelled / fully-refunded / $0 orders (consistent with sync
    // and analytics, which never count these).
    if (isIgnorableWebhookOrder(payload)) {
      return NextResponse.json({ message: "Order ignored (cancelled/refunded/$0)" });
    }

    // Only process if there are fulfillments
    if (!payload.fulfillments || payload.fulfillments.length === 0) {
      return NextResponse.json({ message: "No fulfillments to process" });
    }

    const shopifyOrderId = payload.admin_graphql_api_id;
    // POS (in-person/craft market) sales deduct from the market tote; online
    // orders deduct from main/online stock.
    const isPos = isPosSource(payload.source_name);

    // Quick check outside transaction (optimization, not relied upon for correctness).
    // Treat an order that already has line items as processed too — that catches
    // orders fulfilled and then deliberately UNDONE (undo keeps the items but
    // clears fulfilledAt); re-deducting them would undo the undo.
    const existingOrder = await prisma.shopifyOrder.findUnique({
      where: { shopifyOrderId },
      include: { items: { take: 1, select: { id: true } } },
    });

    if (existingOrder?.fulfilledAt || (existingOrder?.items.length ?? 0) > 0) {
      console.log(`Webhook: Order ${payload.name} already processed, skipping`);
      return NextResponse.json({
        message: "Order already processed",
        orderId: shopifyOrderId
      });
    }

    // Fetch all designs and supplies for matching
    const designs = await prisma.design.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        kitsReady: true,
        canvasPrinted: true,
      },
    });

    const supplies = await prisma.supply.findMany({
      select: {
        id: true,
        name: true,
        quantity: true,
      },
    });

    const designIndex = designNameIndex(designs);

    const supplyMap = supplyNameMap(supplies);

    // Bundles → component supply deductions
    const bundlesRaw = await prisma.bundle.findMany({
      where: { active: true },
      include: { components: { include: { supply: { select: { name: true } } } } },
    });
    const bundleData: BundleData[] = bundlesRaw.map((b) => ({
      id: b.id,
      title: b.title,
      components: b.components.map((c) => ({ quantity: c.quantity, supplyId: c.supplyId, supplyName: c.supply?.name ?? null, chooseFrom: c.chooseFrom })),
    }));
    const bundleMap = buildBundleMap(bundleData);
    const supplyLite = supplies.map((s) => ({ id: s.id, name: s.name }));

    // Build items list with design/supply matching
    const items: {
      designId: string | null;
      supplyId: string | null;
      productTitle: string;
      variantTitle: string | null;
      quantity: number;
      needsKit: boolean;
    }[] = [];

    for (const lineItem of payload.line_items) {
      // Refunded/removed units. The GraphQL fetchers normalise `quantity` to
      // `currentQuantity` via applyLineItemRefunds (lib/shopify.ts), but this
      // REST payload was read raw — so a partially refunded line deducted the
      // ORIGINAL count here and the refunded count via sync, and whichever path
      // ran first decided the number. A fully refunded line deducts nothing.
      const effectiveQuantity = lineItem.current_quantity ?? lineItem.quantity;
      if (effectiveQuantity <= 0) continue;

      const productTitle = lineItem.title;
      const lowerTitle = productTitle.toLowerCase();
      const isIntroProduct = lowerTitle.includes("intro") || lowerTitle.includes("beginner");
      const needsKit = isIntroProduct || parseNeedsKit(lineItem.variant_title);

      // Variant first, product title second — see lib/design-match.ts. A
      // bundle's canvas component is titled by its OPTION ("Intro Kit"), so
      // only the variant says which design it is, and a miss here deducts no
      // canvas and no kit for a sale that took both.
      const matchedDesign = resolveDesign(productTitle, lineItem.variant_title, designIndex) ?? undefined;
      // Variant first, product title second — see lib/supply-match.ts. Title
      // first let the renamed "Project Bag" resolve to a retired row holding 0,
      // and here that does not merely display wrong: it DEDUCTS from the wrong
      // row, taking nothing while the real bag leaves the building.
      const matchedSupply = resolveSupply(productTitle, lineItem.variant_title, supplies, supplyMap) ?? undefined;

      items.push({
        designId: matchedDesign?.id || null,
        supplyId: matchedSupply?.id || null,
        productTitle,
        variantTitle: lineItem.variant_title,
        quantity: effectiveQuantity,
        needsKit: matchedDesign ? needsKit : false,
      });
    }

    // Aggregate updates by designId
    const designUpdatesMap = new Map<string, {
      canvasDeduction: number;
      kitDeduction: number;
      totalSold: number;
      totalKitsSold: number;
    }>();
    const supplyUpdatesMap = new Map<string, number>();

    for (const item of items) {
      // Mystery Bag lines match no design and deduct nothing.
      if (isMysteryBagTitle(item.productTitle)) continue;

      // Bundle line → deduct its components, and nothing else. Checked first and
      // `continue`d, matching orders/fulfill: this path previously fell through
      // and ALSO deducted a design/supply of the same name.
      const bundle = bundleMap.get(normalizeTitle(item.productTitle));
      if (bundle) {
        const { components } = expandBundle(bundle, item.variantTitle, supplyLite);
        for (const comp of components) {
          supplyUpdatesMap.set(comp.supplyId, (supplyUpdatesMap.get(comp.supplyId) || 0) + comp.quantity * item.quantity);
        }
        continue;
      }

      if (item.designId) {
        const existing = designUpdatesMap.get(item.designId) || {
          canvasDeduction: 0,
          kitDeduction: 0,
          totalSold: 0,
          totalKitsSold: 0,
        };
        existing.canvasDeduction += item.quantity;
        existing.totalSold += item.quantity;
        if (item.needsKit) {
          existing.kitDeduction += item.quantity;
          existing.totalKitsSold += item.quantity;
        }
        designUpdatesMap.set(item.designId, existing);
      }

      if (item.supplyId) {
        const existing = supplyUpdatesMap.get(item.supplyId) || 0;
        supplyUpdatesMap.set(item.supplyId, existing + item.quantity);
      }
    }

    // Process in transaction with idempotency check inside
    const result = await prisma.$transaction(async (tx) => {
      // Serialise against the other deduction paths AND against Shopify's own
      // webhook retries. Must come before the re-check below: a check taken
      // before the lock is still a race.
      await lockOrder(tx, shopifyOrderId);
      await labelStockChange(tx, "order", orderNote(payload.name, isPos ? "market" : "online", "webhook"));

      // Check again inside transaction to prevent race conditions
      const existingInTx = await tx.shopifyOrder.findUnique({
        where: { shopifyOrderId },
        include: { items: { take: 1, select: { id: true } } },
      });

      if (existingInTx?.fulfilledAt || (existingInTx?.items.length ?? 0) > 0) {
        // Already processed by another request (race condition avoided) or
        // previously fulfilled-then-undone.
        return { alreadyProcessed: true };
      }

      // Create ShopifyOrder record
      const order = await tx.shopifyOrder.upsert({
        where: { shopifyOrderId },
        create: {
          shopifyOrderId,
          orderNumber: payload.name,
          customerName: payload.billing_address?.name || null,
          sourceName: payload.source_name || null,
          fulfilledAt: new Date(),
          orderDate: payload.created_at ? new Date(payload.created_at) : null,
        },
        update: {
          sourceName: payload.source_name || null,
          fulfilledAt: new Date(),
          orderDate: payload.created_at ? new Date(payload.created_at) : undefined,
        },
      });

      // Create ShopifyOrderItem records
      for (const item of items) {
        await tx.shopifyOrderItem.create({
          data: {
            shopifyOrderId: order.id,
            designId: item.designId,
            supplyId: item.supplyId,
            productTitle: item.productTitle,
            variantTitle: item.variantTitle,
            quantity: item.quantity,
            needsKit: item.needsKit,
            processed: true,
          },
        });
      }

      let kitsDeducted = 0;
      let canvasesDeducted = 0;
      let suppliesDeducted = 0;

      // Process design updates. POS sales draw down the market tote; online
      // sales draw down main/online stock. totalSold/totalKitsSold always
      // increment (a sale is a sale for velocity), regardless of channel.
      // Lock every design and supply this order touches, in id order, BEFORE
      // reading their current counts. The clamp below is a read-modify-write and
      // the order lock does not cover it: a different order for the same design
      // runs under a different key, so both could read the same stock, both
      // clamp to it, and the second decrement would drive the column negative.
      await lockDesigns(tx, [...designUpdatesMap.keys()].sort());
      // Kit stock for a grouped design lives on the group, so locking the
      // design rows no longer serialises two orders for DIFFERENT street signs
      // drawing on the same pool.
      const groupIds = (
        await tx.design.findMany({
          where: { id: { in: [...designUpdatesMap.keys()] }, kitGroupId: { not: null } },
          select: { kitGroupId: true },
        })
      ).map((d) => d.kitGroupId!);
      await lockKitGroups(tx, groupIds);
      await lockSupplies(tx, [...supplyUpdatesMap.keys()].sort());

      for (const [designId, updates] of designUpdatesMap) {
        const design = await tx.design.findUnique({
          where: { id: designId },
          select: { name: true, kitsReady: true, canvasPrinted: true, marketKitsReady: true, marketCanvasPrinted: true, canvasAndover: true },
        });

        if (design) {
          // Canvas draws on the order's own bucket, then on Andover bulk.
          const canvasDraw = drawFrom(
            updates.canvasDeduction,
            isPos ? design.marketCanvasPrinted : design.canvasPrinted,
            design.canvasAndover,
          );
          // Floored at 0: Math.min alone returns a NEGATIVE deduction when the
          // bucket is already negative, which the audit row then records as a
          // negative "deducted" and the response counts as a negative total
          // (see orders #3580/#3583, logged as kits 0 -> -1).
          const actualCanvasDeduction = canvasDraw.total;
          // Kits may be a pool shared with other designs, so the clamp and the
          // decrement both happen in deductKits, which re-reads the pool. Two
          // street signs in one order therefore see it as the other left it.
          const kitDraw = await deductKits(
            tx, designId, isPos ? "market" : "home", updates.kitDeduction,
          );
          const actualKitDeduction = kitDraw.deducted;

          if (isPos && (actualCanvasDeduction < updates.canvasDeduction || actualKitDeduction < updates.kitDeduction)) {
            console.warn(`Webhook: POS order ${payload.name} exceeded market stock for design ${designId} (market tote count likely drifted)`);
          }

          await tx.design.update({
            where: { id: designId },
            data: {
              // Canvas only — deductKits above already moved the kit stock,
              // wherever it lives.
              ...(canvasDraw.fromPrimary > 0
                ? (isPos
                    ? { marketCanvasPrinted: { decrement: canvasDraw.fromPrimary } }
                    : { canvasPrinted: { decrement: canvasDraw.fromPrimary } })
                : {}),
              ...(canvasDraw.fromAndover > 0 ? { canvasAndover: { decrement: canvasDraw.fromAndover } } : {}),
              totalSold: { increment: updates.totalSold },
              totalKitsSold: updates.totalKitsSold > 0 ? { increment: updates.totalKitsSold } : undefined,
            },
          });

          await tx.orderDeduction.create({
            data: {
              shopifyOrderId, orderNumber: payload.name, sourceName: payload.source_name || null,
              bucket: isPos ? "market" : "online", via: "webhook",
              designId, designName: design.name,
              kitsRequested: updates.kitDeduction, kitsDeducted: actualKitDeduction,
              canvasRequested: updates.canvasDeduction, canvasDeducted: actualCanvasDeduction,
              canvasFromAndover: canvasDraw.fromAndover, kitsFromAndover: kitDraw.fromAndover,
            },
          });

          canvasesDeducted += actualCanvasDeduction;
          kitsDeducted += actualKitDeduction;
        }
      }

      // Process supply updates. POS sales draw down the market tote, online
      // sales main stock, and both fall through to Andover bulk rather than
      // deducting nothing. See lib/supply-draw.ts.
      suppliesDeducted += await deductSupplies(tx, supplyUpdatesMap, {
        shopifyOrderId,
        orderNumber: payload.name,
        sourceName: payload.source_name || null,
        isPos,
        via: "webhook",
      });

      return { alreadyProcessed: false, kitsDeducted, canvasesDeducted, suppliesDeducted };
    }, { maxWait: 10_000, timeout: 20_000 });

    if (result.alreadyProcessed) {
      console.log(`Webhook: Order ${payload.name} was already processed (race condition avoided)`);
      return NextResponse.json({
        message: "Order already processed",
        orderId: shopifyOrderId
      });
    }

    console.log(`Webhook processed order ${payload.name}: ${result.canvasesDeducted} canvases, ${result.kitsDeducted} kits, ${result.suppliesDeducted} supplies`);

    return NextResponse.json({
      success: true,
      orderNumber: payload.name,
      kitsDeducted: result.kitsDeducted,
      canvasesDeducted: result.canvasesDeducted,
      suppliesDeducted: result.suppliesDeducted,
    });
  } catch (error) {
    console.error("Error processing fulfillment webhook:", error);
    // Return 500 so Shopify retries — a transient DB failure here would
    // otherwise silently drop the order's deduction with no retry. The
    // transaction is atomic, so a failed attempt leaves no partial state.
    return NextResponse.json({
      error: "Failed to process webhook",
      message: error instanceof Error ? error.message : "Unknown error",
    }, { status: 500 });
  }
}
