import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { lockOrder, lockDesigns } from "@/lib/order-lock";
import { deductKits, lockKitGroups } from "@/lib/kit-group";
import { deductCanvas } from "@/lib/canvas-stock";
import { labelStockChange } from "@/lib/stock-log";
import { STOCK_PARTS, anyDeducted, isDeducted, partTimes, rowIsPart, type StockPart } from "@/lib/ticket-tailor/parts";

export const dynamic = "force-dynamic";

/**
 * POST /api/ticket-tailor/tickets/[ticketId]/deduct
 *
 * Deduct one ticket that arrived after the event's stock came off — a late
 * signup, or a ticket whose canvas was identified only afterwards.
 *
 * Uses the options the event was confirmed with, so a late ticket comes out of
 * the same place as the rest rather than wherever the defaults currently point.
 *
 * It also matches the event HALF FOR HALF. An event whose canvases have gone
 * but whose kits have not gives this ticket a canvas and no bag; when the kits
 * half is deducted later, the event-level pass picks this ticket up with
 * everyone else. Deducting a bag here that the rest of the event has not yet
 * taken would leave one attendee's thread missing from the count.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ ticketId: string }> }) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { ticketId } = await params;

  const ticket = await prisma.ticketTailorTicket.findFirst({
    where: { OR: [{ id: ticketId }, { ttTicketId: ticketId }] },
    include: {
      resolvedDesign: { select: { id: true, name: true } },
      overrideDesign: { select: { id: true, name: true } },
      order: { select: { status: true } },
      event: { select: { id: true, name: true, confirmLocation: true, canvasConfirmedAt: true, kitsConfirmedAt: true } },
    },
  });
  if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

  const design = ticket.overrideDesign ?? ticket.resolvedDesign;
  if (!design) {
    return NextResponse.json({ error: "This ticket has no design yet — map its answer or set an override first." }, { status: 409 });
  }
  if (ticket.voidedAt) {
    return NextResponse.json({ error: "This ticket is voided; deducting it would take stock for a sale that was undone." }, { status: 409 });
  }
  if ((ticket.order?.status ?? "").toLowerCase() === "cancelled") {
    return NextResponse.json({ error: "This ticket's order was cancelled." }, { status: 409 });
  }
  // Cheap pre-check so the common "nothing deducted yet" case does not open a
  // transaction. The decision is RE-TAKEN inside the lock below.
  if (!anyDeducted(partTimes(ticket.event))) {
    return NextResponse.json(
      { error: "Nothing has been deducted for this event yet — deduct the whole event instead of one ticket." },
      { status: 409 },
    );
  }

  const result = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, `tt-event:${ticket.ttEventId}`);
    await labelStockChange(tx, "event", `${ticket.event.name}: late signup, ticket ${ticket.ttTicketId}`);

    /**
     * Which halves the event has taken — re-read inside the lock.
     *
     * The copy fetched above is a race: someone putting a half back while this
     * request is in flight would leave a live row for a half the event says is
     * not deducted, which no discrepancy check looks for and no event-level
     * undo reverses, because that undo only sweeps the halves it holds.
     */
    const fresh = await tx.ticketTailorEvent.findUnique({
      where: { id: ticket.event.id },
      select: { confirmLocation: true, canvasConfirmedAt: true, kitsConfirmedAt: true },
    });
    if (!fresh || !anyDeducted(partTimes(fresh))) return { notConfirmed: true as const };

    // The options the event was confirmed with, so a late ticket comes out of
    // the same place as the rest rather than wherever the defaults point.
    const location = fresh.confirmLocation === "market" ? "market" : "home";
    /** The halves this ticket should have, given what the event has taken. */
    const wanted = (part: StockPart) =>
      isDeducted(partTimes(fresh), part) && (part === "canvas" || ticket.resolvedNeedsKit);

    // Already deducted? Another tab, or a double press. Checked per half: a
    // ticket that got its canvas while the kits were still on the shelf is
    // not "already deducted" once the kits go too.
    const existing = await tx.ticketTailorDeduction.findMany({
      where: { ttTicketId: ticket.ttTicketId, reversedAt: null },
    });
    const todo = STOCK_PARTS.filter(
      (part) => wanted(part) && !existing.some((r) => rowIsPart(r, part)),
    );
    if (todo.length === 0) return { already: true as const };

    await lockDesigns(tx, [design.id]);
    const group = await tx.design.findUnique({ where: { id: design.id }, select: { kitGroupId: true } });
    await lockKitGroups(tx, group?.kitGroupId ? [group.kitGroupId] : []);

    let canvas = 0, kits = 0;
    for (const part of todo) {
      const moved = part === "canvas"
        ? await deductCanvas(tx, design.id, location, 1)
        : await deductKits(tx, design.id, location, 1);
      if (part === "canvas") canvas = moved.deducted; else kits = moved.deducted;
      await tx.ticketTailorDeduction.create({
        data: {
          part,
          ttTicketId: ticket.ttTicketId, ttEventId: ticket.ttEventId,
          designId: design.id, designName: design.name, location,
          ...(part === "canvas"
            ? { canvasRequested: 1, canvasDeducted: moved.deducted, canvasFromAndover: moved.fromAndover }
            : { kitsRequested: 1, kitsDeducted: moved.deducted, kitsFromAndover: moved.fromAndover }),
          skippedForPos: false,
        },
      });
    }

    return { already: false as const, canvas, kits, parts: todo, designName: design.name };
  }, { timeout: 30000 });

  if ("notConfirmed" in result) {
    return NextResponse.json(
      { error: "This event's stock was put back while you were looking at it — nothing to deduct for one ticket." },
      { status: 409 },
    );
  }
  if (result.already) {
    return NextResponse.json({ error: "This ticket has already been deducted." }, { status: 409 });
  }
  return NextResponse.json({ deducted: true, ...result });
}
