import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { meshCountWhere } from "@/lib/mesh-filter";
import { retailDemandWhere, PROCESSED_SALE_ITEMS } from "@/lib/velocity";
import { KIT_GROUP_INCLUDE, kitStockOf } from "@/lib/kit-group";
import {
  analyse,
  clampParam,
  effectiveDays,
  isRetiredSupply,
  sortRows,
  summarise,
  DEFAULT_LEAD_WEEKS,
  DEFAULT_SAFETY_WEEKS,
  DEFAULT_TARGET_MONTHS,
  MIN_DAYS_FOR_CONFIDENCE,
  WEEKS_PER_MONTH,
  WINDOW_DAYS,
  type ReorderKind,
  type ReorderParams,
  type ReorderRow,
} from "@/lib/reorder";

// Smart reorder analysis for all three things we buy: canvases from the
// printer, assembled kits from the kit supplier, and supplies.
//
// The maths lives in lib/reorder.ts and is identical for all three. What
// differs is only the two inputs — what we own and what sold — plus the lead
// time, because they are three different suppliers.
//
// All three return in ONE response. The page tabs between them without
// refetching, and the arithmetic runs over the same order rows either way.

export async function GET(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const url = new URL(request.url);
    const q = url.searchParams;
    const safetyWeeks = clampParam(q.get("safetyWeeks"), DEFAULT_SAFETY_WEEKS, 0, 52);
    const targetMonths = clampParam(q.get("targetMonths"), DEFAULT_TARGET_MONTHS, 1, 24);
    const targetCoverWeeks = Math.round(targetMonths * WEEKS_PER_MONTH);
    // Lead time is per kind and each can be overridden independently, because
    // "6 weeks" is right for the printer and badly wrong for the kit supplier.
    const leadWeeks: Record<ReorderKind, number> = {
      canvas: clampParam(q.get("canvasLeadWeeks"), DEFAULT_LEAD_WEEKS.canvas, 1, 52),
      kit: clampParam(q.get("kitLeadWeeks"), DEFAULT_LEAD_WEEKS.kit, 1, 52),
      supply: clampParam(q.get("supplyLeadWeeks"), DEFAULT_LEAD_WEEKS.supply, 1, 52),
    };
    const paramsFor = (kind: ReorderKind): ReorderParams => ({
      leadWeeks: leadWeeks[kind],
      safetyWeeks,
      targetCoverWeeks,
    });
    // The mesh filter is about designs. Supplies have no mesh count, so it is
    // applied to canvases and kits only rather than silently emptying that tab.
    const meshWhere = meshCountWhere(q.get("meshCount"));

    const now = new Date();
    const windowStart = new Date(now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const [designs, supplies, orders] = await Promise.all([
      prisma.design.findMany({
        where: { deletedAt: null, archivedAt: null, notLiveAt: null, isDraft: false, printVersionOf: null, ...meshWhere },
        select: {
          id: true,
          name: true,
          previewImageUrl: true,
          meshCount: true,
          createdAt: true,
          canvasPrinted: true,
          marketCanvasPrinted: true,
          canvasAndover: true,
          totalSold: true,
          kitsReady: true,
          marketKitsReady: true,
          kitsAndover: true,
          kitGroupId: true,
          ...KIT_GROUP_INCLUDE,
        },
      }),
      prisma.supply.findMany({
        select: {
          id: true,
          name: true,
          imageUrl: true,
          createdAt: true,
          quantity: true,
          marketQuantity: true,
          andoverQuantity: true,
          dmcNumber: true,
        },
      }),
      // Shares the velocity job's population exactly, which is the point of the
      // shared fragment: fulfilled RETAIL orders, windowed by the real order
      // date (fallback to row createdAt for legacy rows) so a batch/backfill
      // sync doesn't dump historical orders into the window. Without the
      // fulfilledAt filter, processed items on draft/unfulfilled orders would
      // inflate the rate vs the velocity view; without the kind filter, a
      // wholesale or donation order would size the reorder.
      // One pass. Design lines and supply lines are the same table keyed off
      // different columns, so a second query with an identical `where` would
      // re-read the same orders to look at the other column.
      prisma.shopifyOrder.findMany({
        where: retailDemandWhere(windowStart),
        select: {
          items: {
            where: PROCESSED_SALE_ITEMS,
            select: { designId: true, supplyId: true, quantity: true, needsKit: true },
          },
        },
      }),
    ]);

    // Units sold in the window, split three ways off one pass.
    //
    // A canvas-only sale and a "+ kit" sale are both one design unit, but only
    // the second consumes a bag — so kit demand counts off `needsKit`. Sizing a
    // kit order from canvas sales would over-order by the whole canvas-only
    // share, about 28% of units (the kit-order planner's attach rate).
    const canvasSold = new Map<string, number>();
    const kitSold = new Map<string, number>();
    const supplySold = new Map<string, number>();
    for (const order of orders) {
      for (const item of order.items) {
        if (item.designId) {
          canvasSold.set(item.designId, (canvasSold.get(item.designId) || 0) + item.quantity);
          if (item.needsKit) kitSold.set(item.designId, (kitSold.get(item.designId) || 0) + item.quantity);
        }
        if (item.supplyId) {
          supplySold.set(item.supplyId, (supplySold.get(item.supplyId) || 0) + item.quantity);
        }
      }
    }

    /* ---------------------------------------------------------------- canvas */

    const canvasRows: ReorderRow[] = designs.map((d) => {
      // Deliberately includes Andover, unlike "on hand" elsewhere in the app
      // (stock-targets: on hand = Home + Market, Andover is NOT). For a REORDER
      // the question is "do we own enough", and Andover stock is ours —
      // ordering more from the printer because 303 canvases sit in bulk storage
      // would be wrong. Named `stock` rather than `onHand` so it can't be read
      // as the Home+Market figure the pickup and low-stock screens mean.
      const stock = d.canvasPrinted + (d.marketCanvasPrinted || 0) + (d.canvasAndover || 0);
      const units = canvasSold.get(d.id) || 0;
      const r = analyse({ stock, units, effectiveDays: effectiveDays(d.createdAt, now) }, paramsFor("canvas"));
      return {
        kind: "canvas" as const,
        id: d.id,
        key: `canvas-${d.id}`,
        name: d.name,
        subtitle: null,
        href: `/design/${d.id}/info`,
        previewImageUrl: d.previewImageUrl,
        meshCount: d.meshCount,
        stock,
        here: d.canvasPrinted,
        market: d.marketCanvasPrinted || 0,
        andover: d.canvasAndover || 0,
        unitsInWindow: units,
        ...r,
        totalSold: d.totalSold,
      };
    });

    /* ------------------------------------------------------------------- kits */

    // Kits are pooled: several designs can share one pile of interchangeable
    // bags, and every member reports the WHOLE pool (see kitStockOf). So a pool
    // gets ONE row, holding the pool's stock against the COMBINED demand of
    // every member — per-member rows would compare the same bags with a
    // fraction of the demand once per member and under-order every time.
    // Canvases stay per design: only the thread is interchangeable.
    type KitAccumulator = {
      id: string;
      name: string;
      members: string[];
      previewImageUrl: string | null;
      meshCount: number | null;
      createdAt: Date;
      stock: number;
      here: number;
      market: number;
      andover: number;
      units: number;
      poolId: string | null;
    };
    const kitByKey = new Map<string, KitAccumulator>();
    for (const d of designs) {
      const k = kitStockOf(d);
      const units = kitSold.get(d.id) || 0;
      const key = d.kitGroupId ?? d.id;
      const existing = kitByKey.get(key);
      if (existing) {
        // Second member of a pool: its stock is the SAME bags already counted,
        // so only the demand and the history window accumulate.
        existing.units += units;
        existing.members.push(d.name);
        if (d.createdAt < existing.createdAt) existing.createdAt = d.createdAt;
        continue;
      }
      kitByKey.set(key, {
        id: d.id, // any member: every kit write routes to the group
        name: d.kitGroupId && k.groupName ? k.groupName : d.name,
        members: [d.name],
        // One member's artwork would read as "these are Comm Ave bags" when any
        // member can use them, so a pool row carries no thumbnail.
        previewImageUrl: d.kitGroupId ? null : d.previewImageUrl,
        meshCount: d.kitGroupId ? null : d.meshCount,
        createdAt: d.createdAt,
        stock: k.home + k.market + k.andover,
        here: k.home,
        market: k.market,
        andover: k.andover,
        units,
        poolId: d.kitGroupId ?? null,
      });
    }

    const kitRows: ReorderRow[] = [...kitByKey.values()].map((a) => {
      const r = analyse(
        { stock: a.stock, units: a.units, effectiveDays: effectiveDays(a.createdAt, now) },
        paramsFor("kit"),
      );
      return {
        kind: "kit" as const,
        id: a.id,
        key: a.poolId ? `kit-pool-${a.poolId}` : `kit-${a.id}`,
        name: a.name,
        subtitle: a.poolId ? `Shared bags · ${a.members.join(", ")}` : null,
        href: `/design/${a.id}/kit`,
        previewImageUrl: a.previewImageUrl,
        meshCount: a.meshCount,
        stock: a.stock,
        here: a.here,
        market: a.market,
        andover: a.andover,
        unitsInWindow: a.units,
        ...r,
        totalSold: 0,
      };
    });

    /* --------------------------------------------------------------- supplies */

    // Retired rows are kept forever so historical order lines still resolve,
    // but they are not things to buy — and the dead "Project Bag (retired)"
    // carries enough mis-matched sales to top the list if it is left in.
    const supplyRows: ReorderRow[] = supplies.filter((s) => !isRetiredSupply(s.name)).map((s) => {
      const stock = s.quantity + (s.marketQuantity || 0) + (s.andoverQuantity || 0);
      const units = supplySold.get(s.id) || 0;
      // MIN_DAYS_FOR_CONFIDENCE as the floor: a Supply row's createdAt is when
      // it was added here, not when the product started selling, so a freshly
      // seeded row would otherwise turn one sale into a triple-digit order.
      const r = analyse(
        { stock, units, effectiveDays: effectiveDays(s.createdAt, now, WINDOW_DAYS, MIN_DAYS_FOR_CONFIDENCE) },
        paramsFor("supply"),
      );
      return {
        kind: "supply" as const,
        id: s.id,
        key: `supply-${s.id}`,
        name: s.name,
        // A thread row is loose thread for sale, a different pile from the kit
        // thread in InventoryItem — worth saying so on a buying screen.
        subtitle: s.dmcNumber ? `Loose thread · DMC ${s.dmcNumber} (retail bin only)` : null,
        href: "/inventory?tab=supplies",
        previewImageUrl: s.imageUrl,
        meshCount: null,
        stock,
        here: s.quantity,
        market: s.marketQuantity || 0,
        andover: s.andoverQuantity || 0,
        unitsInWindow: units,
        ...r,
        totalSold: 0,
      };
    });

    const section = (kind: ReorderKind, rows: ReorderRow[]) => ({
      rows: sortRows(rows),
      summary: {
        ...summarise(rows),
        leadWeeks: leadWeeks[kind],
        safetyWeeks,
        // The number that actually decides the flag: anything with fewer weeks
        // of supply than this is surfaced.
        reorderPointWeeks: leadWeeks[kind] + safetyWeeks,
        targetMonths,
        windowDays: WINDOW_DAYS,
      },
    });

    return NextResponse.json({
      canvas: section("canvas", canvasRows),
      kit: section("kit", kitRows),
      supply: section("supply", supplyRows),
    });
  } catch (error) {
    console.error("Error building reorder analysis:", error);
    return NextResponse.json({ error: "Failed to build reorder analysis" }, { status: 500 });
  }
}
