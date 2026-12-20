import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { lockOrder, lockDesigns } from "@/lib/order-lock";
import { deductKits, restoreKits, lockKitGroups } from "@/lib/kit-group";
import { deductCanvas, restoreCanvas } from "@/lib/canvas-stock";
import { posDayKey } from "@/lib/pos-events";
import { labelStockChange } from "@/lib/stock-log";
import { buildDeductionPlan, type PlanTicket } from "@/lib/ticket-tailor/plan";
import {
  STOCK_PARTS,
  firstDeductedAt,
  isDeducted,
  parseStockPart,
  partNoun,
  partTimes,
  stateFor,
  withoutPart,
  type PartTimes,
  type StockPart,
} from "@/lib/ticket-tailor/parts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Deducting an event's canvases and kits — each half on its own.
 *
 * This is the ONLY place in the Ticket Tailor integration that moves stock, and
 * it runs only when someone presses the button after physically pulling what it
 * covers. Syncing and webhooks never touch a count.
 *
 * The two halves are independent because they happen at different moments: the
 * canvases are pulled and printed days ahead, the bags of thread are often made
 * the night before. One all-or-nothing press meant deducting bags that did not
 * exist yet, or undoing the whole event to come back to them later.
 *
 * Confirming the same half twice is impossible: the re-check happens inside the
 * locked transaction, so a double click, two tabs, or two people at once all
 * end with one deduction and a clear "already done". The lock is taken per
 * EVENT, not per half, so deducting canvases and kits at the same instant
 * serialises rather than racing on the same design rows.
 */

type Location = "home" | "market";

/** The fields `parts.ts` reads, so a `select` cannot silently drop one. */
const PART_SELECT = { canvasConfirmedAt: true, kitsConfirmedAt: true } as const;

/**
 * The event columns that follow from the two timestamps.
 *
 * Every write of a half goes through this, so `state`, `confirmedAt` and the
 * legacy `confirmDeductKits` mirror can never drift from the columns that
 * actually decide anything.
 */
function eventFieldsFor(parts: PartTimes, startsAt: Date, now: Date) {
  return {
    canvasConfirmedAt: parts.canvas,
    kitsConfirmedAt: parts.kits,
    state: stateFor(parts, { startsAt, now }),
    confirmedAt: firstDeductedAt(parts),
    confirmDeductKits: parts.kits != null,
  };
}

async function loadEvent(id: string) {
  return prisma.ticketTailorEvent.findFirst({ where: { OR: [{ id }, { ttEventId: id }] } });
}

/** Tickets in the shape the planner wants, with overrides already applied. */
async function planTicketsFor(ttEventId: string): Promise<PlanTicket[]> {
  const tickets = await prisma.ticketTailorTicket.findMany({
    where: { ttEventId },
    include: {
      resolvedDesign: { select: { id: true, name: true } },
      overrideDesign: { select: { id: true, name: true } },
      order: { select: { status: true } },
    },
  });
  return tickets.map((t) => {
    const design = t.overrideDesign ?? t.resolvedDesign;
    const s = (t.order?.status ?? "").toLowerCase();
    return {
      ttTicketId: t.ttTicketId,
      attendeeName: t.attendeeName,
      canvasAnswer: t.canvasAnswer,
      designId: design?.id ?? null,
      designName: design?.name ?? null,
      needsKit: t.resolvedNeedsKit,
      status: (t.overrideDesignId ? "override" : t.resolveStatus) as PlanTicket["status"],
      masked: !!t.canvasAnswer && /^\*+$/.test(t.canvasAnswer.trim()),
      voided: !!t.voidedAt,
      orderCancelled: ["cancelled", "canceled", "refunded", "voided"].includes(s),
      manuallyExcluded: !!t.excludedAt,
    };
  });
}

/**
 * POST — deduct ONE half.
 *
 * Body: { part: "canvas" | "kits", location, skipDesignIds }
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const body = await request.json().catch(() => ({}));

  // No default. A request that does not say which half it means is a bug in
  // the caller, and guessing would move the wrong stock.
  const part = parseStockPart(body.part);
  if (!part) {
    return NextResponse.json(
      { error: `Say which half to deduct: "canvas" or "kits".` },
      { status: 400 },
    );
  }

  // Sip-and-stitch stock always comes from HOME, falling back to Andover. The
  // market tote is physically for craft markets, so an event never draws on
  // it — there is no UI choice, and `location` is only read so an old or
  // scripted request is not silently reinterpreted.
  const location: Location = body.location === "market" ? "market" : "home";
  const skipDesignIds: string[] = Array.isArray(body.skipDesignIds)
    ? body.skipDesignIds.filter((x: unknown) => typeof x === "string")
    : [];

  const event = await loadEvent(id);
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const already = partTimes(event);
  if (isDeducted(already, part)) {
    return NextResponse.json(
      {
        error:
          `This event's ${part === "kits" ? "kits were" : "canvases were"} already deducted on ` +
          `${already[part]?.toISOString().slice(0, 10)}. Put them back first if you need to redo it.`,
      },
      { status: 409 },
    );
  }
  if (event.state === "historical" && !event.allowHistoricalConfirm) {
    return NextResponse.json(
      { error: "This event started before automatic deduction existed, so its canvases were already taken out by hand. Unlock it first if you are sure." },
      { status: 409 },
    );
  }

  const tickets = await planTicketsFor(event.ttEventId);
  // The planner's `deductKits` decides which column the lines carry. Asked for
  // the canvas half it returns canvas-only lines; asked for kits it returns
  // lines carrying kits, and the ones wanting no kit fall out below.
  const plan = buildDeductionPlan(tickets, { deductKits: part === "kits", skipDesignIds });

  // An unidentified pick blocks the whole event: deducting around it would
  // quietly understate what left the shelf.
  if (plan.unmapped.length || plan.noAnswer.length) {
    return NextResponse.json({
      error: "Some tickets still have no design",
      unmapped: plan.unmapped.length,
      noAnswer: plan.noAnswer.length,
      hint: "Map each answer, override the ticket, or mark the answer as not a canvas.",
    }, { status: 409 });
  }
  if (plan.lines.length === 0 && plan.skipped.length === 0) {
    return NextResponse.json({ error: "Nothing to deduct" }, { status: 409 });
  }

  // Lines this half actually moves. For kits that drops every ticket whose
  // design needs no bag; a kits pass over an event where nothing is kitted
  // writes no rows at all and simply records that the half is dealt with.
  const qtyOf = (l: { canvas: number; kits: number }) => (part === "canvas" ? l.canvas : l.kits);
  const lines = plan.lines.filter((l) => qtyOf(l) > 0);

  const designIds = [...new Set([
    ...lines.map((l) => l.designId),
    ...plan.skipped.map((s) => s.designId),
  ])];

  const result = await prisma.$transaction(async (tx) => {
    // FIRST statement, as in every Shopify path: a check taken before the lock
    // is still a race. Keyed per event — not per half — so deducting canvases
    // and kits at the same instant serialises instead of racing on the same
    // design rows.
    await lockOrder(tx, `tt-event:${event.ttEventId}`);
    await labelStockChange(tx, "event", `${event.name}: ${part === "kits" ? "kits" : "canvases"} deducted from ${location}`);

    // Re-read inside the lock. This is what makes a second click safe.
    const fresh = await tx.ticketTailorEvent.findUnique({
      where: { id: event.id },
      select: { ...PART_SELECT, startsAt: true },
    });
    if (!fresh) return { alreadyConfirmed: true as const };
    const freshParts = partTimes(fresh);
    if (isDeducted(freshParts, part)) return { alreadyConfirmed: true as const };

    await lockDesigns(tx, [...designIds].sort());
    const groupIds = (
      await tx.design.findMany({
        where: { id: { in: designIds }, kitGroupId: { not: null } },
        select: { kitGroupId: true },
      })
    ).map((d) => d.kitGroupId!);
    await lockKitGroups(tx, groupIds);

    const rows: {
      part: StockPart;
      ttTicketId: string; designId: string; designName: string | null;
      canvasRequested: number; canvasDeducted: number; canvasFromAndover: number;
      kitsRequested: number; kitsDeducted: number; kitsFromAndover: number;
      skippedForPos: boolean;
    }[] = [];

    // A row moves ONE half, so every column of the other half is zero. That is
    // what lets an undo of one half be a row filter rather than arithmetic on
    // a row two different passes have written to.
    const blank = {
      canvasRequested: 0, canvasDeducted: 0, canvasFromAndover: 0,
      kitsRequested: 0, kitsDeducted: 0, kitsFromAndover: 0,
    };

    for (const line of lines) {
      const moved = part === "canvas"
        ? await deductCanvas(tx, line.designId, location, line.canvas)
        : await deductKits(tx, line.designId, location, line.kits);
      rows.push({
        part,
        ttTicketId: line.ttTicketId, designId: line.designId, designName: line.designName,
        ...blank,
        ...(part === "canvas"
          ? { canvasRequested: line.canvas, canvasDeducted: moved.deducted, canvasFromAndover: moved.fromAndover }
          : { kitsRequested: line.kits, kitsDeducted: moved.deducted, kitsFromAndover: moved.fromAndover }),
        skippedForPos: false,
      });
    }

    // Skipped designs still get a row, with nothing deducted, so the decision
    // is on the record rather than invisible.
    const skippedTickets = tickets.filter((t) =>
      t.designId && skipDesignIds.includes(t.designId) &&
      !t.voided && !t.orderCancelled && !t.manuallyExcluded &&
      (part === "canvas" || t.needsKit));
    for (const t of skippedTickets) {
      rows.push({
        part,
        ttTicketId: t.ttTicketId, designId: t.designId!, designName: t.designName ?? null,
        ...blank,
        ...(part === "canvas" ? { canvasRequested: 1 } : { kitsRequested: 1 }),
        skippedForPos: true,
      });
    }

    if (rows.length) {
      await tx.ticketTailorDeduction.createMany({
        data: rows.map((r) => ({ ...r, ttEventId: event.ttEventId, location })),
      });
    }

    const now = new Date();
    const nextParts: PartTimes = { ...freshParts, [part]: now };
    await tx.ticketTailorEvent.update({
      where: { id: event.id },
      data: { ...eventFieldsFor(nextParts, fresh.startsAt, now), confirmLocation: location },
    });

    // Mark the day a sip-and-stitch so the craft-market packing list stops
    // counting it. A day already classified as something else is left alone and
    // reported as a discrepancy instead.
    const day = posDayKey(event.startsAt);
    const existingDay = await tx.posEvent.findUnique({ where: { day } });
    if (!existingDay) {
      await tx.posEvent.create({ data: { day, kind: "sip_and_stitch", name: event.name } });
    }

    return { alreadyConfirmed: false as const, rows, location };
  }, { timeout: 30000 });

  if (result.alreadyConfirmed) {
    return NextResponse.json({ error: "Already deducted by another request" }, { status: 409 });
  }

  const live = result.rows.filter((r) => !r.skippedForPos);
  const deducted = live.reduce((s, r) => s + (part === "canvas" ? r.canvasDeducted : r.kitsDeducted), 0);
  const requested = live.reduce((s, r) => s + (part === "canvas" ? r.canvasRequested : r.kitsRequested), 0);

  return NextResponse.json({
    confirmed: true,
    part,
    location: result.location,
    deducted,
    requested,
    noun: partNoun(part, deducted),
    tickets: live.length,
    skipped: result.rows.length - live.length,
    shortLines: live.filter((r) =>
      part === "canvas" ? r.canvasDeducted < r.canvasRequested : r.kitsDeducted < r.kitsRequested).length,
  });
}

/**
 * DELETE — put one half back, or both.
 *
 * `?part=canvas` or `?part=kits` reverses that half only; no `part` reverses
 * everything this event has taken. Replays the audit rows rather than
 * recomputing from the tickets, exactly as the Shopify undo does: what was
 * actually deducted is the only safe basis for putting it back, and the rows
 * carry the Andover split so each unit returns where it came from.
 */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const raw = new URL(request.url).searchParams.get("part");
  const part = parseStockPart(raw);
  if (raw !== null && !part) {
    return NextResponse.json({ error: `Unknown part "${raw}" — use "canvas", "kits", or leave it off for both.` }, { status: 400 });
  }
  const parts: StockPart[] = part ? [part] : [...STOCK_PARTS];

  const event = await loadEvent(id);
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const held = partTimes(event);
  if (!parts.some((p) => isDeducted(held, p))) {
    return NextResponse.json(
      { error: part ? `This event's ${partNoun(part, 2)} have not been deducted.` : "Nothing has been deducted for this event." },
      { status: 409 },
    );
  }

  const result = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, `tt-event:${event.ttEventId}`);
    await labelStockChange(tx, "event-undo", `${event.name}: ${parts.join(" and ")} put back`);

    const fresh = await tx.ticketTailorEvent.findUnique({
      where: { id: event.id },
      select: { ...PART_SELECT, startsAt: true },
    });
    if (!fresh) return { restoredCanvas: 0, restoredKits: 0, rows: 0 };

    const rows = await tx.ticketTailorDeduction.findMany({
      where: { ttEventId: event.ttEventId, reversedAt: null, part: { in: parts } },
    });

    const designIds = [...new Set(rows.map((r) => r.designId).filter(Boolean) as string[])];
    if (designIds.length) {
      await lockDesigns(tx, designIds.sort());
      await lockKitGroups(tx, (
        await tx.design.findMany({ where: { id: { in: designIds }, kitGroupId: { not: null } }, select: { kitGroupId: true } })
      ).map((d) => d.kitGroupId!));
    }

    let restoredCanvas = 0, restoredKits = 0;
    for (const r of rows) {
      if (!r.designId || r.skippedForPos) continue;
      const loc = r.location === "market" ? "market" : "home";
      // A row only ever holds one half's numbers; the other call is a no-op.
      await restoreCanvas(tx, r.designId, loc, r.canvasDeducted, r.canvasFromAndover);
      await restoreKits(tx, r.designId, loc, r.kitsDeducted, r.kitsFromAndover);
      restoredCanvas += r.canvasDeducted;
      restoredKits += r.kitsDeducted;
    }

    if (rows.length) {
      await tx.ticketTailorDeduction.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { reversedAt: new Date() },
      });
    }

    // Clear the timestamps even when no row moved: a kits pass over an event
    // where nothing is kitted writes no rows, and the timestamp is then the
    // only record that the half was dealt with — so it is the only thing an
    // undo has to clear.
    const now = new Date();
    const nextParts = parts.reduce<PartTimes>((acc, p) => withoutPart(acc, p), partTimes(fresh));
    await tx.ticketTailorEvent.update({
      where: { id: event.id },
      data: eventFieldsFor(nextParts, fresh.startsAt, now),
    });

    return { restoredCanvas, restoredKits, rows: rows.length };
  }, { timeout: 30000 });

  return NextResponse.json({ undone: true, parts, ...result });
}
