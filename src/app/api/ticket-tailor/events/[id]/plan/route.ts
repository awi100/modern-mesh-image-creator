import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { kitStockOf, KIT_GROUP_INCLUDE } from "@/lib/kit-pool";
import { posDayKey } from "@/lib/pos-events";
import { buildDeductionPlan, posOverlap, type PlanTicket } from "@/lib/ticket-tailor/plan";
import { drawFrom } from "@/lib/stock-draw";
import { STOCK_PARTS, isDeducted, partTimes, type StockPart } from "@/lib/ticket-tailor/parts";

export const dynamic = "force-dynamic";

/**
 * GET /api/ticket-tailor/events/[id]/plan?location=market
 *
 * Exactly what pressing Deduct would do, including where each unit would come
 * from and whether anything would run short — so the owners see the outcome
 * before the stock moves, not after.
 *
 * Both halves are always previewed. Canvases and kits are deducted
 * separately, so the page needs the shortfall for each of them at once rather
 * than one answer that depends on a toggle; which half the button then presses
 * is the page's business, not this route's.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  // Home by default: an event never pulls from the market tote (see the confirm
  // route). The parameter stays so the preview can still be asked about the
  // other bucket if that is ever needed.
  const location = searchParams.get("location") === "market" ? "market" : "home";
  // One skip list PER HALF. The two presses are days apart and the till sells
  // the two separately — 18 of the 33 POS units across the sip-and-stitch days
  // so far were canvas-only — so "already rung up" is answered once per half,
  // and a shared list would skip a bag no POS sale ever took.
  const skipOf: Record<StockPart, string[]> = {
    canvas: (searchParams.get("skipCanvas") ?? "").split(",").filter(Boolean),
    kits: (searchParams.get("skipKits") ?? "").split(",").filter(Boolean),
  };

  const event = await prisma.ticketTailorEvent.findFirst({ where: { OR: [{ id }, { ttEventId: id }] } });
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const tickets = await prisma.ticketTailorTicket.findMany({
    where: { ttEventId: event.ttEventId },
    include: {
      resolvedDesign: { select: { id: true, name: true } },
      overrideDesign: { select: { id: true, name: true } },
      order: { select: { status: true } },
    },
  });

  const planTickets: PlanTicket[] = tickets.map((t) => {
    const design = t.overrideDesign ?? t.resolvedDesign;
    const s = (t.order?.status ?? "").toLowerCase();
    return {
      ttTicketId: t.ttTicketId, attendeeName: t.attendeeName, canvasAnswer: t.canvasAnswer,
      designId: design?.id ?? null, designName: design?.name ?? null,
      needsKit: t.resolvedNeedsKit,
      status: (t.overrideDesignId ? "override" : t.resolveStatus) as PlanTicket["status"],
      masked: !!t.canvasAnswer && /^\*+$/.test(t.canvasAnswer.trim()),
      voided: !!t.voidedAt,
      orderCancelled: ["cancelled", "canceled", "refunded", "voided"].includes(s),
      manuallyExcluded: !!t.excludedAt,
    };
  });

  // One plan per half, because each carries its own skip list. `deductKits`
  // picks which column the lines carry: false gives canvas-only lines, true
  // gives lines carrying kits.
  const plans: Record<StockPart, ReturnType<typeof buildDeductionPlan>> = {
    canvas: buildDeductionPlan(planTickets, { deductKits: false, skipDesignIds: skipOf.canvas }),
    kits: buildDeductionPlan(planTickets, { deductKits: true, skipDesignIds: skipOf.kits }),
  };
  // Skip-independent: a skipped design moves from `lines` to `skipped`, it
  // never becomes unmapped. Either plan answers these identically.
  const counts = plans.canvas;
  // The POS list is built from a plan with NO skips, so a design stays on the
  // list once it is ticked. Built from the skipped plan, ticking a box removed
  // the box — and there was then no way to untick it.
  const unskipped = buildDeductionPlan(planTickets, { deductKits: true });

  const designIds = [...new Set(unskipped.totals.map((t) => t.designId))];
  const designs = designIds.length ? await prisma.design.findMany({
    where: { id: { in: designIds } },
    select: {
      id: true, name: true,
      canvasPrinted: true, marketCanvasPrinted: true, canvasAndover: true,
      kitsReady: true, marketKitsReady: true, kitsAndover: true,
      kitGroupId: true, ...KIT_GROUP_INCLUDE,
    },
  }) : [];
  const designById = new Map(designs.map((d) => [d.id, d]));

  /**
   * Where one half's units would come from, design by design.
   *
   * Computed with the same `drawFrom` the deduction uses, so the preview
   * cannot disagree with the outcome — and, for kits, walked with a running
   * balance per POOL rather than per design. Several designs can share one
   * pile of interchangeable bags and `kitStockOf` reports the WHOLE pool to
   * every member, so two designs each wanting 2 bags from a pool of 3 would
   * each be told there was enough. The deduction itself clamps correctly
   * because it writes as it goes; only the warning was wrong.
   */
  const drawsFor = (part: StockPart) => {
    const left = new Map<string, { primary: number; andover: number }>();
    return plans[part].totals.flatMap((tot) => {
      const d = designById.get(tot.designId);
      const want = part === "canvas" ? tot.canvas : tot.kits;
      if (!d || want <= 0) return [];
      const kits = kitStockOf(d);
      // Canvases are per design; only the thread is interchangeable.
      const key = part === "canvas" ? d.id : (d.kitGroupId ?? d.id);
      const pool = left.get(key) ?? (part === "canvas"
        ? { primary: location === "home" ? d.canvasPrinted : d.marketCanvasPrinted, andover: d.canvasAndover }
        : { primary: location === "home" ? kits.home : kits.market, andover: kits.andover });
      const draw = drawFrom(want, pool.primary, pool.andover);
      left.set(key, {
        primary: pool.primary - draw.fromPrimary,
        andover: pool.andover - draw.fromAndover,
      });
      return [{ designId: tot.designId, designName: tot.designName, want, ...draw }];
    });
  };

  const day = posDayKey(event.startsAt);
  const posByDesign = new Map<string, { designId: string; units: number; kits: number }>();
  if (designIds.length) {
    const from = new Date(`${day}T00:00:00-05:00`);
    const to = new Date(from.getTime() + 36 * 3600 * 1000);
    const items = await prisma.shopifyOrderItem.findMany({
      where: {
        designId: { in: designIds },
        order: { sourceName: "pos", OR: [
          { orderDate: { gte: from, lte: to } },
          { orderDate: null, createdAt: { gte: from, lte: to } },
        ] },
      },
      select: { designId: true, quantity: true, needsKit: true, order: { select: { orderDate: true, createdAt: true } } },
    });
    for (const i of items) {
      if (posDayKey(i.order.orderDate ?? i.order.createdAt) !== day) continue;
      const e = posByDesign.get(i.designId!) ?? { designId: i.designId!, units: 0, kits: 0 };
      e.units += i.quantity; if (i.needsKit) e.kits += i.quantity;
      posByDesign.set(i.designId!, e);
    }
  }

  // Anything that must be dealt with before either button can be pressed.
  // "Already deducted" is NOT one of them: it is true of one half at a time,
  // so it belongs on that half rather than on the event.
  const blockers: string[] = [];
  if (event.state === "historical" && !event.allowHistoricalConfirm) {
    blockers.push("This event is historical — its canvases were already taken out by hand. Unlock it to confirm anyway.");
  }
  if (counts.masked.length) blockers.push(`${counts.masked.length} tickets have a hidden answer ("****") — the API key cannot read customer data.`);
  if (counts.unmapped.length) blockers.push(`${counts.unmapped.length} tickets picked a canvas that is not mapped to a design.`);
  if (counts.noAnswer.length) blockers.push(`${counts.noAnswer.length} tickets have no canvas answer — set one or leave them out.`);

  // One block per half: what it would take, where from, what would fall short,
  // whether it has already gone, and whether the button is pressable.
  const held = partTimes(event);
  const parts = Object.fromEntries(STOCK_PARTS.map((part) => {
    const draws = drawsFor(part);
    return [part, {
      deductedAt: held[part]?.toISOString() ?? null,
      total: part === "canvas" ? plans.canvas.totalCanvas : plans.kits.totalKits,
      draws,
      short: draws.filter((x) => x.short > 0)
        .map((x) => ({ designId: x.designId, designName: x.designName, short: x.short })),
      skipped: plans[part].skipped,
      // Pressable while this half is still on the shelf and the event has
      // something resolved. A kits pass over an event where nothing is kitted
      // deducts nothing and simply records that the half is dealt with, which
      // is what keeps a later signup from being told its kit is missing.
      canConfirm: !isDeducted(held, part) && blockers.length === 0 && plans[part].lines.length > 0,
    }];
  }));

  return NextResponse.json({
    location,
    parts,
    counts: {
      unmapped: counts.unmapped.length, noAnswer: counts.noAnswer.length,
      ignored: counts.ignored.length, excluded: counts.excluded.length, masked: counts.masked.length,
    },
    // Every design the till also sold that day, for both halves; each half
    // filters it to what the till actually took of ITS stock.
    posOverlap: posOverlap(unskipped.totals, posByDesign),
    posDay: day,
    blockers,
  });
}
