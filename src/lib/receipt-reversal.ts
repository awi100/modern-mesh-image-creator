/**
 * Undoing a receipt.
 *
 * Receiving moves two things in one transaction — a stock column and a cost
 * layer — so unreceiving has to move the same two back, together. This module
 * is the pure half: it decides what a reversal would do and whether it may
 * happen at all. The write is `reverseReceipt` in receiving-write.ts.
 *
 * WHAT REVERSAL IS FOR. A receipt is a claim that specific goods are in the
 * building. It is wrong when somebody counted the wrong box, received against
 * the wrong invoice, or pressed go on a dry run that was already stale. It is
 * NOT the way to record goods that arrived and then left: that is a sale or a
 * write-off, and reversing instead would delete the evidence that they were
 * ever here.
 *
 * NOTHING IS DELETED. The receipt keeps its row and gains `reversedAt` and a
 * reason; its layers keep their rows and are zeroed. A financial record that
 * disappears takes with it the fact that it ever happened, and the reason a
 * count was corrected is usually more interesting than the count.
 *
 * ZEROED, SPECIFICALLY, MEANS `quantity` AND `remaining` BOTH 0. `valueFifo`
 * and `valueNewestFirst` walk `remaining`, `consumeFifo` draws against it, and
 * the periodic consumption figure is received-minus-remaining. Zeroing only
 * one of the pair leaves a layer that either still prices stock nobody has or
 * reports units consumed that were never received. `landedUnitCost` is left
 * alone: it is the rate the receipt was booked at, and that is a fact about
 * what happened, not a quantity.
 *
 * THE "ALREADY SOLD" GUARD IS NOT `remaining`. The obvious check — refuse if
 * any layer has `remaining < quantity` — is, today, vacuous: nothing in this
 * codebase ever decrements `remaining`. `consumeFifo` returns the draws and
 * leaves the writing to a caller, and no caller writes them; all 250 live
 * layers have `remaining === quantity`. A guard that always passes is worse
 * than no guard, because it reads as protection.
 *
 * So the real check is the STOCK COLUMN. If a receipt added 50 canvases and
 * the design now holds 38, twelve have left the building since — sold,
 * taken to an event, or counted out by hand — and putting 50 back would drive
 * the column to -12 and invent a shortage that nothing downstream could
 * explain. The `remaining` check is kept as well, so that if consumption ever
 * does start being written this module tightens rather than lies; but it is
 * the stock comparison that does the work, and that is why both are here.
 */

import type { StockTarget } from "./receiving";

/** A cost layer the receipt created, as stored. */
export interface ReversibleLayer {
  id: string;
  /** What the layer was booked at. */
  quantity: number;
  /** What is left of it. See the note above on why this is not the guard. */
  remaining: number;
  landedUnitCost: number;
  /** For messages — the supplier's description of the line. */
  label: string;
  /** Where its units were added. Null if the line has no resolvable target. */
  target: StockTarget | null;
}

/** What one stock row holds right now. */
export interface StockReading {
  target: StockTarget;
  onHand: number;
}

export interface PlannedStockPutBack {
  target: StockTarget;
  /** Units to subtract. */
  take: number;
  onHand: number;
  /** Every layer label feeding this row, for the report. */
  labels: string[];
}

export interface ReversalPlan {
  receiptId: string;
  /** Layers to zero. */
  layers: ReversibleLayer[];
  /** Stock decrements, aggregated per row. */
  stock: PlannedStockPutBack[];
  /** Fatal. Nothing may be written while any of these stand. */
  problems: string[];
  totalUnits: number;
  /** The value coming off the books. */
  totalCost: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Identity of a stock row, so two layers hitting the same column aggregate. */
export const stockKey = (t: StockTarget) => `${t.model}:${t.id}:${t.field}`;

/**
 * What reversing this receipt would do, and whether it may.
 *
 * `stock` must carry a reading for every target the layers name; a missing
 * one is a problem rather than an assumed zero, because assuming zero would
 * make the "enough on hand" check pass by being unable to see the row.
 */
export function planReversal(args: {
  receiptId: string;
  reversedAt: Date | null;
  layers: ReversibleLayer[];
  stock: StockReading[];
  /** Units this receipt booked, per purchase line — used only to notice a
   *  receipt whose layers predate `CostLayer.receiptId`. */
  receiptLineUnits: number;
}): ReversalPlan {
  const problems: string[] = [];

  if (args.reversedAt)
    problems.push(
      `This receipt was already reversed on ${args.reversedAt.toISOString().slice(0, 10)}.`,
    );

  // A receipt booked before CostLayer.receiptId existed has no layers it can
  // claim. Refusing is the only safe answer: the layers on those purchase
  // lines are real and are indistinguishable from any other, so a reversal
  // would either zero the wrong ones or silently put stock back for free.
  if (args.layers.length === 0 && args.receiptLineUnits > 0)
    problems.push(
      `No cost layer carries this receipt's id, but it booked ${args.receiptLineUnits} unit(s). ` +
        `It predates CostLayer.receiptId and cannot be reversed automatically — the layers it ` +
        `created cannot be told apart from any other layer on the same lines.`,
    );

  for (const l of args.layers) {
    if (!l.target)
      problems.push(`"${l.label}" has no stock target, so its units cannot be put back.`);
    // Kept deliberately, though nothing decrements `remaining` today — see the
    // module note. If consumption is ever written, this starts refusing.
    if (l.remaining < l.quantity)
      problems.push(
        `"${l.label}" has already been drawn on: ${l.quantity - l.remaining} of ${l.quantity} ` +
          `unit(s) consumed. Reverse it by hand, or write an adjusting layer.`,
      );
    if (l.remaining > l.quantity)
      problems.push(
        `"${l.label}" has remaining ${l.remaining} above its quantity ${l.quantity}, which should ` +
          `be impossible. Refusing rather than guessing.`,
      );
  }

  // Aggregate per stock row BEFORE comparing with what is on hand. Two layers
  // can land on the same column — a partial shipment of one design received
  // twice, or two lines of the same design in one receipt — and checked one at
  // a time they each pass against the same untouched count, then overdraw it
  // together.
  const byRow = new Map<string, PlannedStockPutBack>();
  for (const l of args.layers) {
    if (!l.target) continue;
    const k = stockKey(l.target);
    const row = byRow.get(k);
    if (row) {
      row.take += l.quantity;
      row.labels.push(l.label);
    } else {
      byRow.set(k, { target: l.target, take: l.quantity, onHand: NaN, labels: [l.label] });
    }
  }

  const readings = new Map(args.stock.map((s) => [stockKey(s.target), s.onHand]));
  for (const row of byRow.values()) {
    const onHand = readings.get(stockKey(row.target));
    if (onHand === undefined) {
      problems.push(
        `No current count for ${row.target.model}.${row.target.field} ` +
          `(${row.labels.join(", ")}), so it cannot be checked. Refusing.`,
      );
      continue;
    }
    row.onHand = onHand;
    if (onHand < row.take)
      problems.push(
        `${row.labels.join(", ")}: this receipt added ${row.take} to ` +
          `${row.target.model}.${row.target.field}, but only ${onHand} ${
            onHand === 1 ? "is" : "are"
          } there now — ${row.take - onHand} have left since. Putting ${row.take} back would ` +
          `drive the count to ${onHand - row.take}. Correct the count by hand instead.`,
      );
  }

  return {
    receiptId: args.receiptId,
    layers: args.layers,
    stock: [...byRow.values()],
    problems,
    totalUnits: args.layers.reduce((s, l) => s + l.quantity, 0),
    totalCost: round2(args.layers.reduce((s, l) => s + l.quantity * l.landedUnitCost, 0)),
  };
}
