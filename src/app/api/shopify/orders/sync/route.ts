import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import {
  fetchRecentlyFulfilledOrders,
  fetchCompletedDraftLinks,
  parseNeedsKit,
  normalizeTitle,
  visibleCustomAttributes,
  isPosSource,
} from "@/lib/shopify";
import { isMysteryBagTitle } from "@/lib/mystery-bag";
import { lockOrder, lockDesigns, lockSupplies } from "@/lib/order-lock";
import { deductKits, lockKitGroups } from "@/lib/kit-group";
import { drawFrom } from "@/lib/stock-draw";
import { deductSupplies } from "@/lib/supply-draw";
import { labelStockChange, orderNote } from "@/lib/stock-log";
import { resolveSupply, supplyNameMap } from "@/lib/supply-match";
import { designNameIndex, resolveDesign } from "@/lib/design-match";
import { classifyOrderKind, countsAsRetailDemand, ORDER_KIND_LABEL } from "@/lib/order-kind";
import { buildBundleMap, expandBundle, type BundleData } from "@/lib/bundles";

interface SyncResult {
  synced: number;
  alreadyProcessed: number;
  errors: string[];
  syncedOrders: { orderNumber: string; itemCount: number; kind: string }[];
  /** Orders synced as something other than a sale, so the UI can say so. */
  nonRetail: { orderNumber: string; kind: string; label: string }[];
  /** Set when draft orders could not be read (missing API scope). */
  draftWarning?: string;
}

// POST - Sync fulfilled orders from Shopify
// Finds orders that are fulfilled in Shopify but not yet processed locally
export async function POST() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    // Check if Shopify is configured
    if (!process.env.SHOPIFY_STORE_DOMAIN || !process.env.SHOPIFY_ADMIN_TOKEN) {
      return NextResponse.json(
        { error: "Shopify not configured" },
        { status: 500 }
      );
    }

    // Fetch fulfilled orders from Shopify (last 60 days)
    const sixtyDaysAgo = new Date();
    sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

    const shopifyData = await fetchRecentlyFulfilledOrders(sixtyDaysAgo);
    const fulfilledOrders = shopifyData.orders.nodes;

    if (fulfilledOrders.length === 0) {
      return NextResponse.json({
        synced: 0,
        alreadyProcessed: 0,
        errors: [],
        syncedOrders: [],
        nonRetail: [],
      } as SyncResult);
    }

    // Get all Shopify order IDs that we've already processed. An order counts
    // as processed if it was fulfilled locally OR if it already has line-item
    // rows — the latter catches orders that were fulfilled and then
    // deliberately UNDONE (undo clears fulfilledAt but keeps the items).
    // Re-syncing an undone order would silently re-deduct inventory and undo
    // the undo. A row with no items at all stays eligible for a real sync.
    const processedOrders = await prisma.shopifyOrder.findMany({
      where: {
        shopifyOrderId: {
          in: fulfilledOrders.map((o) => o.id),
        },
        OR: [
          { fulfilledAt: { not: null } },
          { items: { some: {} } },
        ],
      },
      select: { shopifyOrderId: true },
    });

    const processedIds = new Set(processedOrders.map((o) => o.shopifyOrderId));

    // Draft reconciliation: a draft order fulfilled in-app carries the DRAFT's
    // id locally, but once completed in Shopify it becomes a real order with a
    // NEW id that would deduct again here. Map completed drafts -> their order
    // and, if we already fulfilled the draft locally, treat that order as
    // processed so it isn't double-deducted.
    // A missing read_draft_orders scope is reported, not swallowed. This whole
    // block, and the open-draft list on the Orders page, failed silently for
    // months on a token without that scope: console.error on a server route is
    // nobody's dashboard, so the feature looked absent rather than broken.
    // Completing the draft in Shopify and letting sync pick up the real order
    // works without the scope; only pre-completion visibility needs it.
    let draftWarning: string | undefined;
    try {
      const draftLinks = await fetchCompletedDraftLinks(sixtyDaysAgo);
      if (draftLinks.length > 0) {
        const fulfilledDrafts = await prisma.shopifyOrder.findMany({
          where: { shopifyOrderId: { in: draftLinks.map((l) => l.draftId) }, items: { some: {} } },
          select: { shopifyOrderId: true },
        });
        const fulfilledDraftSet = new Set(fulfilledDrafts.map((d) => d.shopifyOrderId));
        for (const link of draftLinks) {
          if (fulfilledDraftSet.has(link.draftId)) processedIds.add(link.orderId);
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      draftWarning = /access denied|ACCESS_DENIED/i.test(msg)
        ? "Shopify token is missing the read_draft_orders scope, so open draft orders aren't listed. Completed drafts still sync as normal orders."
        : `Draft reconciliation skipped: ${msg}`;
      console.error("Draft reconciliation failed (continuing without it):", e);
    }

    // Find orders that need to be synced
    const ordersToSync = fulfilledOrders.filter(
      (order) => !processedIds.has(order.id)
    );

    if (ordersToSync.length === 0) {
      return NextResponse.json({
        synced: 0,
        alreadyProcessed: fulfilledOrders.length,
        errors: [],
        syncedOrders: [],
        nonRetail: [],
      } as SyncResult);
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

    // Bundles: one line item ("Essentials Bundle") that deducts several
    // component supplies (some fixed, one customer-choice via the variant).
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

    // Process each order
    const result: SyncResult = {
      synced: 0,
      alreadyProcessed: processedIds.size,
      errors: [],
      syncedOrders: [],
      nonRetail: [],
      draftWarning,
    };

    for (const shopifyOrder of ordersToSync) {
      try {
        // POS (in-person/craft market) sales deduct from the market tote;
        // online orders deduct from main/online stock. A draft-originated order
        // is neither POS nor a market sale, so it lands on home stock — which is
        // where a donation, replacement or wholesale box is packed from.
        const isPos = isPosSource(shopifyOrder.sourceName);

        // Why this order exists. Donations, damaged-goods replacements and
        // wholesale orders all deduct stock exactly like a sale; the kind is
        // what keeps them out of the sales rate that sizes reorders.
        const kind = classifyOrderKind({
          sourceName: shopifyOrder.sourceName,
          tags: shopifyOrder.tags,
          totalAmount: shopifyOrder.currentTotalPriceSet?.shopMoney?.amount ?? null,
        });

        // Build items list with design/supply matching
        const items: {
          designId: string | null;
          supplyId: string | null;
          productTitle: string;
          variantTitle: string | null;
          quantity: number;
          needsKit: boolean;
          customAttributes: { key: string; value: string }[];
        }[] = [];

        for (const lineItem of shopifyOrder.lineItems.nodes) {
          const productTitle = lineItem.product?.title || lineItem.title;
          const lowerTitle = productTitle.toLowerCase();
          const isIntroProduct = lowerTitle.includes("intro") || lowerTitle.includes("beginner");
          const needsKit = isIntroProduct || parseNeedsKit(lineItem.variantTitle);

          // Variant first, product title second — see lib/design-match.ts.
          // A bundle's canvas component is titled by its OPTION ("Intro Kit"),
          // so only the variant says which design it is. Here a miss does not
          // merely display wrong: the sale deducts no canvas and no kit at all.
          const matchedDesign = resolveDesign(productTitle, lineItem.variantTitle, designIndex) ?? undefined;
          // Variant first, product title second — see lib/supply-match.ts. Title
          // first let the renamed "Project Bag" resolve to a retired row holding
          // 0, and here that does not merely display wrong: it DEDUCTS from the
          // wrong row, taking nothing while the real bag leaves the building.
          const matchedSupply = resolveSupply(productTitle, lineItem.variantTitle, supplies, supplyMap) ?? undefined;

          items.push({
            designId: matchedDesign?.id || null,
            supplyId: matchedSupply?.id || null,
            productTitle,
            variantTitle: lineItem.variantTitle,
            quantity: lineItem.quantity,
            needsKit: matchedDesign ? needsKit : false,
            customAttributes: visibleCustomAttributes(lineItem.customAttributes),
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

          // Bundle line → its components only. Checked first and `continue`d,
          // matching orders/fulfill and the webhook: falling through also
          // deducted a design/supply that happened to share the bundle's name.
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

        // Process in transaction
        const txOutcome = await prisma.$transaction(async (tx) => {
          // Serialise against the webhook, manual fulfil, and another sync.
          await lockOrder(tx, shopifyOrder.id);
          await labelStockChange(tx, "order", orderNote(shopifyOrder.name, isPos ? "market" : "online", "sync", kind));

          // Re-check INSIDE the transaction. The processed-id set above was
          // built once per request, before any of this ran, so it cannot see an
          // order another run processed in the meantime — and unlike the other
          // two paths this one had no in-transaction guard at all, so two
          // concurrent syncs each deducted the full order. The Orders page
          // auto-syncs on mount, so two tabs (or a refresh mid-sync) was enough.
          const existingInTx = await tx.shopifyOrder.findUnique({
            where: { shopifyOrderId: shopifyOrder.id },
            include: { items: { take: 1, select: { id: true } } },
          });
          if (existingInTx?.fulfilledAt || (existingInTx?.items.length ?? 0) > 0) {
            return { skipped: true };
          }

          // Create ShopifyOrder record
          const order = await tx.shopifyOrder.upsert({
            where: { shopifyOrderId: shopifyOrder.id },
            create: {
              shopifyOrderId: shopifyOrder.id,
              orderNumber: shopifyOrder.name,
              customerName: shopifyOrder.billingAddress?.name || null,
              sourceName: shopifyOrder.sourceName || null,
              kind,
              fulfilledAt: new Date(),
              // Real order-placed date (not our sync time) so velocity buckets correctly.
              orderDate: shopifyOrder.createdAt ? new Date(shopifyOrder.createdAt) : null,
            },
            update: {
              sourceName: shopifyOrder.sourceName || null,
              // Deliberately NOT overwriting kind on update: a correction made
              // on the Orders page is a human decision, and re-syncing the same
              // order must not reset it to the guess.
              fulfilledAt: new Date(),
              orderDate: shopifyOrder.createdAt ? new Date(shopifyOrder.createdAt) : undefined,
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
                customAttributes: item.customAttributes.length > 0 ? item.customAttributes : undefined,
              },
            });
          }

          // Process design updates. POS sales draw down the market tote;
          // online sales draw down main/online stock. totalSold/totalKitsSold
          // always increment regardless of channel.
          // Lock every design and supply this order touches, in id order, BEFORE
          // reading their current counts. The clamp below is a read-modify-write and
          // the order lock does not cover it: a different order for the same design
          // runs under a different key, so both could read the same stock, both
          // clamp to it, and the second decrement would drive the column negative.
          await lockDesigns(tx, [...designUpdatesMap.keys()].sort());
          // A grouped design's kit stock sits on the group, outside the design
          // locks taken above.
          await lockKitGroups(tx, (
            await tx.design.findMany({
              where: { id: { in: [...designUpdatesMap.keys()] }, kitGroupId: { not: null } },
              select: { kitGroupId: true },
            })
          ).map((d) => d.kitGroupId!));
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
              const actualCanvasDeduction = canvasDraw.total;
              // Kits may be pooled across designs; deductKits draws from
              // whichever row holds the stock, Andover included.
              const kitDraw = await deductKits(tx, designId, isPos ? "market" : "home", updates.kitDeduction);
              const actualKitDeduction = kitDraw.deducted;

              if (isPos && (actualCanvasDeduction < updates.canvasDeduction || actualKitDeduction < updates.kitDeduction)) {
                console.warn(`Sync: POS order ${shopifyOrder.name} exceeded market stock for design ${designId} (market tote count likely drifted)`);
              }

              await tx.design.update({
                where: { id: designId },
                data: {
                  // Canvas only — the kit half is already done, above.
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
                  shopifyOrderId: shopifyOrder.id, orderNumber: shopifyOrder.name, sourceName: shopifyOrder.sourceName || null,
                  bucket: isPos ? "market" : "online", via: "sync", kind,
                  designId, designName: design.name,
                  kitsRequested: updates.kitDeduction, kitsDeducted: actualKitDeduction,
                  canvasFromAndover: canvasDraw.fromAndover, kitsFromAndover: kitDraw.fromAndover,
                  canvasRequested: updates.canvasDeduction, canvasDeducted: actualCanvasDeduction,
                },
              });
            }
          }

          // Process supply updates. POS sales draw down the market tote,
          // online sales main stock, and both fall through to Andover bulk
          // rather than deducting nothing. See lib/supply-draw.ts.
          await deductSupplies(tx, supplyUpdatesMap, {
            shopifyOrderId: shopifyOrder.id,
            orderNumber: shopifyOrder.name,
            sourceName: shopifyOrder.sourceName || null,
            isPos,
            via: "sync",
            kind,
          });
        }, { maxWait: 10_000, timeout: 20_000 });

        // An order skipped by the in-transaction guard was NOT synced here —
        // counting it as synced told the user work had happened that hadn't.
        if (txOutcome?.skipped) {
          result.alreadyProcessed++;
        } else {
          result.synced++;
          result.syncedOrders.push({
            orderNumber: shopifyOrder.name,
            itemCount: items.length,
            kind,
          });
          if (!countsAsRetailDemand(kind)) {
            result.nonRetail.push({ orderNumber: shopifyOrder.name, kind, label: ORDER_KIND_LABEL[kind] });
          }
        }
      } catch (error) {
        console.error(`Error syncing order ${shopifyOrder.name}:`, error);
        result.errors.push(`${shopifyOrder.name}: ${error instanceof Error ? error.message : "Unknown error"}`);
      }
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("Error syncing orders:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to sync orders" },
      { status: 500 }
    );
  }
}
