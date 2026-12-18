/**
 * Receiving a purchase order.
 *
 * The importers are COST ONLY: they record money for goods that arrived months
 * ago and are already counted. This is the other half — the one path in the
 * app that is allowed to turn a purchase order into stock.
 *
 * Why it exists at all: an invoice can be paid for and still be at the
 * supplier. Sanhome SH20261107 ($6,399.60, shipped by sea) and DFS 18403 /
 * 18407 are all in that state. They carry a purchase order and its lines, and
 * deliberately NO cost layer, because a layer asserts the stock is here to be
 * valued. Receiving is what makes that assertion.
 *
 * Four rules, each of which is a way this can go wrong:
 *
 * 1. THE QUANTITY IS WHAT ARRIVED, NEVER WHAT WAS BILLED. Sanhome sends free
 *    extras — 50 becomes 52, 100 becomes 105, 200 becomes 210 — so only a
 *    physical count knows how many are in the box. There is no way to derive
 *    it from the invoice, which is why receiving cannot be automated from the
 *    data file and why this takes a count per line.
 *
 * 2. THE RATE FOLLOWS. The money is fixed at what the invoice said; the units
 *    are whatever turned up. So the landed unit cost is the line's whole cost
 *    divided by what ARRIVED. Extras make every unit cheaper rather than
 *    arriving as free units at zero — the same reasoning as
 *    `poolReplacementCost`, and for the same reason: the first canvases off a
 *    batch and the extras are the same canvas and sell for the same price.
 *
 * 3. THE COUNT AND ITS COST MOVE TOGETHER OR NOT AT ALL. One transaction
 *    writes the receipt, the cost layer and the stock column. Half of that
 *    applied is worse than none: stock with no layer reads as uncovered (free)
 *    inventory, and a layer with no stock inflates the valuation of goods
 *    nobody has.
 *
 * 4. A LINE IS RECEIVED ONCE. The `@@unique([receiptId, lineId])` on
 *    ReceiptLine only stops a line appearing twice on the SAME receipt; it
 *    says nothing across two receipts, and partial shipments mean a PO can
 *    legitimately have several. So the real guard is `alreadyReceived` here,
 *    computed from every un-reversed receipt on the order and checked inside
 *    the transaction.
 *
 * Everything in this file is pure so it can be tested without a database. The
 * writer is scripts/receive-invoice.ts.
 */

import { round2 } from "./costing";

/**
 * Where the boxes physically landed.
 *
 * Deliberately not the market tote. Stock reaches the tote only as an explicit
 * transfer out of home — that is what the tote means — so making it a receive
 * destination would let goods appear there without ever having been home.
 */
export type ReceiptLocation = "home" | "andover";

export const RECEIPT_LOCATIONS: ReceiptLocation[] = ["home", "andover"];

export const isReceiptLocation = (s: string): s is ReceiptLocation =>
  (RECEIPT_LOCATIONS as string[]).includes(s);

/** Which row, and which column on it, a received unit lands in. */
export interface StockTarget {
  model: "design" | "kitGroup" | "supply" | "inventoryItem";
  id: string;
  field: string;
}

export interface ReceivableLine {
  id: string;
  /** "canvas" | "kit" | "supply" | "thread" */
  kind: string;
  designId: string | null;
  kitGroupId: string | null;
  supplyId: string | null;
  threadKey: string | null;
  /** What the supplier called it. Used only for messages. */
  label: string;
  /** As billed on the invoice. */
  quantity: number;
  unitCost: number;
  allocatedCost: number;
  /** Units of this line already booked by un-reversed receipts on this order. */
  alreadyReceived: number;
}

export interface PlannedLine {
  lineId: string;
  label: string;
  kind: string;
  billed: number;
  arrived: number;
  /** arrived - billed. Positive is free extras, negative is a short shipment. */
  difference: number;
  /** The whole line's landed cost: goods plus its share of freight and fees. */
  lineCost: number;
  /** lineCost / arrived. */
  unitCost: number;
  target: StockTarget;
}

export interface ReceiptPlan {
  lines: PlannedLine[];
  /** Lines nothing arrived for. Left off the receipt entirely rather than
   *  booked at 0, because a 0-unit ReceiptLine would trip the already-received
   *  guard and make the line unreceivable when the rest of it turns up. */
  nothingArrived: string[];
  /** Fatal. The plan must not be written while any of these stand. */
  problems: string[];
  /** Arrived < billed. Not fatal, but it reprices the line upward, so it
   *  wants a human. */
  shortLines: string[];
  /** Arrived > billed: free extras, which cheapen the line. */
  extraLines: string[];
  totalUnits: number;
  totalCost: number;
}

/**
 * The landed unit cost to book a receipt at.
 *
 * The money is what the invoice fixed — goods plus this line's allocated share
 * of freight, duty and payment fees. The divisor is what arrived.
 *
 * Both directions are handled the same way, which is a choice worth stating.
 * Extras cheapen the line, which is plainly right. A SHORT shipment makes
 * every arrived unit dearer, which keeps all the money on the balance sheet as
 * inventory — right when the rest is still coming, wrong when it never will
 * and the supplier owes a credit. The caller requires an explicit flag for a
 * short line for exactly that reason; a credit note belongs in its own
 * adjusting layer rather than hidden in this rate.
 *
 * Kept to six decimals, NOT to cents. A rate is not a money figure — it gets
 * multiplied by a quantity before anybody sees a dollar — and rounding it to
 * cents first throws the remainder away: $500 over 52 arrived units is
 * $9.6153…, and booking that as $9.62 values the lot at $500.24, so the
 * inventory quietly stops reconciling with the invoice that paid for it. The
 * error scales with the quantity, and free extras are exactly the case that
 * makes the division inexact.
 */
export function receiptUnitCost(
  billedQuantity: number,
  unitCost: number,
  allocatedCost: number,
  arrivedQuantity: number,
): number {
  if (arrivedQuantity <= 0) return 0;
  return round6((billedQuantity * unitCost + allocatedCost) / arrivedQuantity);
}

const round6 = (n: number) => Math.round((n + Number.EPSILON) * 1e6) / 1e6;

/** The whole line's landed cost, which a receipt never changes. */
export function lineLandedCost(billedQuantity: number, unitCost: number, allocatedCost: number) {
  return round2(billedQuantity * unitCost + allocatedCost);
}

/**
 * Which stock column a line's units belong in.
 *
 * Returns null when the line has no target — an unresolved import line, where
 * every target column is null. Those must be corrected with the importer's
 * `--reconcile` before the goods can be received, not received into nowhere:
 * stock that moves with no layer behind it reads as free inventory forever.
 */
export function stockTargetFor(
  line: Pick<ReceivableLine, "kind" | "designId" | "kitGroupId" | "supplyId" | "threadKey">,
  location: ReceiptLocation,
): StockTarget | null {
  const home = location === "home";

  switch (line.kind) {
    case "canvas":
      if (!line.designId) return null;
      return {
        model: "design",
        id: line.designId,
        field: home ? "canvasPrinted" : "canvasAndover",
      };

    case "kit":
      // A pooled bag's stock lives on the KitGroup. Members' own kit columns
      // are held at 0 (see kit-pool.ts), so adding to a member would create
      // stock the pool does not know about and that kitStockOf cannot see.
      if (line.kitGroupId)
        return {
          model: "kitGroup",
          id: line.kitGroupId,
          field: home ? "kitsReady" : "kitsAndover",
        };
      if (!line.designId) return null;
      return {
        model: "design",
        id: line.designId,
        field: home ? "kitsReady" : "kitsAndover",
      };

    case "supply":
      if (!line.supplyId) return null;
      return {
        model: "supply",
        id: line.supplyId,
        field: home ? "quantity" : "andoverQuantity",
      };

    case "thread":
      // InventoryItem has no location columns — kit thread is one pile, kept
      // at home — so `location` is deliberately ignored here rather than
      // silently losing andover-bound skeins.
      if (!line.threadKey) return null;
      return { model: "inventoryItem", id: line.threadKey, field: "skeins" };

    default:
      return null;
  }
}

/** "<dmcNumber>-<size>" as stored on a thread line. */
export function parseThreadKey(key: string): { dmcNumber: string; size: number } | null {
  const m = /^(.+)-(\d+)$/.exec(key);
  if (!m) return null;
  const size = Number(m[2]);
  if (!Number.isInteger(size) || size <= 0) return null;
  return { dmcNumber: m[1], size };
}

/**
 * Work out exactly what one receipt will do, before anything is written.
 *
 * `arrived` is keyed by line id and holds the PHYSICAL count. A line absent
 * from the map is not part of this receipt at all — that is how a partial
 * shipment is expressed.
 */
export function planReceipt(args: {
  lines: ReceivableLine[];
  arrived: Map<string, number>;
  location: ReceiptLocation;
}): ReceiptPlan {
  const { lines, arrived, location } = args;

  const planned: PlannedLine[] = [];
  const nothingArrived: string[] = [];
  const problems: string[] = [];
  const shortLines: string[] = [];
  const extraLines: string[] = [];

  for (const [lineId] of arrived) {
    if (!lines.some((l) => l.id === lineId))
      problems.push(`count given for "${lineId}", which is not a line on this order`);
  }

  for (const line of lines) {
    if (!arrived.has(line.id)) continue;
    const count = arrived.get(line.id) ?? 0;

    if (!Number.isInteger(count) || count < 0) {
      problems.push(`${line.label}: arrived count ${count} is not a whole number of units`);
      continue;
    }

    // The guard the ReceiptLine unique constraint cannot give: it is scoped to
    // one receipt, and a PO may legitimately have several.
    if (line.alreadyReceived > 0) {
      problems.push(
        `${line.label}: ${line.alreadyReceived} unit(s) already received on an earlier receipt — ` +
          `reverse that receipt before booking this line again`,
      );
      continue;
    }

    if (count === 0) {
      nothingArrived.push(line.label);
      continue;
    }

    const target = stockTargetFor(line, location);
    if (!target) {
      problems.push(
        `${line.label}: no stock target (kind "${line.kind}" with every target column null) — ` +
          `point the line at something with the importer's --reconcile first`,
      );
      continue;
    }

    const difference = count - line.quantity;
    if (difference < 0)
      shortLines.push(`${line.label}: ${count} arrived against ${line.quantity} billed`);
    if (difference > 0)
      extraLines.push(`${line.label}: ${count} arrived against ${line.quantity} billed`);

    planned.push({
      lineId: line.id,
      label: line.label,
      kind: line.kind,
      billed: line.quantity,
      arrived: count,
      difference,
      lineCost: lineLandedCost(line.quantity, line.unitCost, line.allocatedCost),
      unitCost: receiptUnitCost(line.quantity, line.unitCost, line.allocatedCost, count),
      target,
    });
  }

  return {
    lines: planned,
    nothingArrived,
    problems,
    shortLines,
    extraLines,
    totalUnits: planned.reduce((s, p) => s + p.arrived, 0),
    totalCost: round2(planned.reduce((s, p) => s + p.lineCost, 0)),
  };
}

/**
 * What the purchase order's status becomes once this receipt is booked.
 *
 * "received" only when every line is fully in. A short line leaves the order
 * "partial", which is the point: an order that is still owed goods should not
 * read the same as one that is closed.
 */
export function purchaseOrderStatusAfter(
  lines: { quantity: number; receivedTotal: number }[],
): "ordered" | "partial" | "received" {
  if (lines.length === 0) return "ordered";
  const anyReceived = lines.some((l) => l.receivedTotal > 0);
  if (!anyReceived) return "ordered";
  return lines.every((l) => l.receivedTotal >= l.quantity) ? "received" : "partial";
}
