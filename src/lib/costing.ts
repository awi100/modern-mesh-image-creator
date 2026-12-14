/**
 * Inventory costing.
 *
 * Two numbers, arrived at two different ways, and it matters which is which.
 *
 * WHAT WE STILL HAVE is valued by FIFO over cost layers. Quantities come from
 * the existing columns on Design/Supply/InventoryItem, which are what the app
 * has always counted; layers supply the price.
 *
 * WHAT WE USED is measured periodically: received minus remaining. It is NOT
 * the sum of recorded movements, because stock leaves this business without a
 * record — a canvas handed over at a sip-and-stitch, a raffle prize, a sample
 * posted to a shop. A perpetual ledger understates consumption every time
 * someone forgets, and silently. Purchases are evidenced by supplier invoices
 * and the remaining count is a real number, so their difference is right
 * whether or not anybody wrote the removal down. It is also the shape
 * Form 1125-A wants: opening + purchases - ending.
 *
 * The price of that choice is that the TOTAL is sound and the BREAKDOWN is
 * not. Shopify sales are known exactly (OrderDeduction), and some manual
 * removals carry a reason. Whatever is left is reported as `unaccounted`
 * rather than folded into retail COGS, because stock nobody recorded leaving
 * is not evidence of a sale. See `consumptionBreakdown`.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

export type Costed = "canvas" | "kit" | "supply" | "thread";

/** Identifies one costed thing. Exactly one of the ids is set. */
export interface ItemKey {
  kind: Costed;
  designId?: string | null;
  /**
   * Set instead of designId for a kit bag that serves a shared pool. A
   * member's own kit columns are held at 0, so a layer keyed to one member
   * would price stock it does not hold; keyed to every member it would
   * multiply one purchase by five. See kit-pool.ts.
   */
  kitGroupId?: string | null;
  supplyId?: string | null;
  threadKey?: string | null;
}

export const keyOf = (k: ItemKey) =>
  `${k.kind}:${k.designId ?? k.kitGroupId ?? k.supplyId ?? k.threadKey ?? ""}`;

/* -------------------------------------------------------------------------- */
/* Landed cost allocation                                                     */
/* -------------------------------------------------------------------------- */

export type AllocationMethod = "quantity" | "value" | "manual";

export interface AllocatableLine {
  id: string;
  quantity: number;
  unitCost: number;
  /** Only read when the method is "manual". */
  allocatedCost?: number;
}

/**
 * Spread freight, duty and the rest across the lines they arrived with.
 *
 * "value" (the default) splits in proportion to each line's extended cost, so
 * a $3.92 canvas carries more freight than a $3.20 one. "quantity" splits per
 * unit, which is closer to the truth when a shipment is priced by piece or
 * weight — Sanhome's air freight on 400 canvases, say.
 *
 * Rounding is settled by giving the remainder to the largest line, so the
 * allocated amounts always sum to exactly the cost being spread. Letting each
 * line round independently leaves a few cents unattached to anything, which
 * then fails reconciliation against the invoice for no useful reason.
 */
export function allocateCosts(
  lines: AllocatableLine[],
  totalToAllocate: number,
  method: AllocationMethod = "value",
): Map<string, number> {
  const out = new Map<string, number>();
  if (lines.length === 0) return out;

  if (method === "manual") {
    for (const l of lines) out.set(l.id, round2(l.allocatedCost ?? 0));
    return out;
  }

  const weight = (l: AllocatableLine) =>
    method === "quantity" ? l.quantity : l.quantity * l.unitCost;
  const total = lines.reduce((s, l) => s + weight(l), 0);

  // Nothing to weight by (a free sample order, or every line zero-priced):
  // fall back to an even split so the cost still lands somewhere.
  if (total <= 0) {
    const each = round2(totalToAllocate / lines.length);
    for (const l of lines) out.set(l.id, each);
  } else {
    for (const l of lines) out.set(l.id, round2((weight(l) / total) * totalToAllocate));
  }

  const drift = round2(totalToAllocate - sum([...out.values()]));
  if (drift !== 0) {
    const biggest = [...lines].sort((a, b) => weight(b) - weight(a))[0];
    out.set(biggest.id, round2((out.get(biggest.id) ?? 0) + drift));
  }
  return out;
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Landed unit cost for one line, once its share of the extras is known. */
export function landedUnitCost(quantity: number, unitCost: number, allocated: number): number {
  if (quantity <= 0) return 0;
  return round2((quantity * unitCost + allocated) / quantity);
}

/**
 * Unit cost for a lot the supplier topped up at no charge — free extras, or a
 * reprint making good on a batch that printed badly.
 *
 * The money is unchanged and the units went up, so the rate goes down: the
 * paid line's whole landed cost is spread across every unit that arrived, paid
 * and free alike. Both lines then carry this same rate.
 *
 * The alternative is to cost the free units at zero and leave the paid ones
 * alone. That keeps the same total, but it reports the first canvases off a
 * reprinted batch as expensive and the rest as free, when the two are the same
 * canvas and sell for the same price. Pooling tells you what a unit of this
 * design actually cost, which is the number a margin is worth taking against.
 *
 * Pass freeUnits = 0 and this is just `landedUnitCost`.
 */
export function poolReplacementCost(
  paid: { quantity: number; unitCost: number; allocatedCost: number },
  freeUnits: number,
): number {
  const units = paid.quantity + Math.max(0, freeUnits);
  if (units <= 0) return 0;
  return round2((paid.quantity * paid.unitCost + paid.allocatedCost) / units);
}

/* -------------------------------------------------------------------------- */
/* One invoice line, many stock rows                                          */
/* -------------------------------------------------------------------------- */

export interface SplitShare {
  id: string;
  quantity: number;
}

/**
 * One invoice line, several stock rows.
 *
 * Suppliers bill "needle minders x 300" or "snip scissors x 120" as a single
 * line, but we hold them per design and per colour. The invoice says nothing
 * about how the 300 divided up, so there is no honest way to derive it — the
 * cost per unit is the one thing the invoice does pin down, so that is what is
 * preserved, and the units are spread evenly across the rows that matched.
 *
 * Both totals are conserved exactly: the quantities sum to `quantity` (the
 * remainder goes to the earliest rows, one each, rather than being rounded
 * away) and every unit carries the same rate, so quantity x rate reconciles
 * against the line. A row that ends up with 0 units is still returned, so a
 * caller can tell "matched but got nothing" from "did not match".
 *
 * This is a guess about WHERE the units sit, never about WHAT they cost. It is
 * wrong in detail — the real order was probably not 25 of each — and any
 * report that cares about a single colour's cost should say so.
 */
export function splitUnitsEvenly(quantity: number, targetIds: string[]): SplitShare[] {
  const n = targetIds.length;
  if (n === 0) return [];
  const base = Math.floor(Math.max(0, quantity) / n);
  let remainder = Math.max(0, quantity) - base * n;
  return targetIds.map((id) => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return { id, quantity: base + extra };
  });
}

/* -------------------------------------------------------------------------- */
/* Opening layers: stock that predates any invoice                            */
/* -------------------------------------------------------------------------- */

/** The slice of PricingSettings an opening rate is derived from. */
export interface OpeningRateSettings {
  skeinCost: number;
  kitHardwareCost: number;
  canvasCostXS: number;
  canvasCostSmall: number;
  canvasCostMedium: number;
  canvasCostLarge: number;
  canvasCostXL: number;
  xsMaxArea: number;
  smallMaxArea: number;
  mediumMaxArea: number;
  largeMaxArea: number;
}

export type CanvasTier = "XS" | "Small" | "Medium" | "Large" | "XL";

/**
 * Size tier by finished area, the same cutoffs the pricing page uses.
 *
 * Unlike the pricing route this takes no mesh count. A 13ct intro canvas is
 * printed and invoiced by Sanhome like any other canvas, so it is tiered on
 * area like any other; its thread bag is a separate DFS purchase.
 */
export function canvasTierFor(areaSqIn: number, s: OpeningRateSettings): CanvasTier {
  if (areaSqIn <= s.xsMaxArea) return "XS";
  if (areaSqIn <= s.smallMaxArea) return "Small";
  if (areaSqIn <= s.mediumMaxArea) return "Medium";
  if (areaSqIn <= s.largeMaxArea) return "Large";
  return "XL";
}

export function canvasTierCost(tier: CanvasTier, s: OpeningRateSettings): number {
  switch (tier) {
    case "XS":
      return s.canvasCostXS;
    case "Small":
      return s.canvasCostSmall;
    case "Medium":
      return s.canvasCostMedium;
    case "Large":
      return s.canvasCostLarge;
    case "XL":
      return s.canvasCostXL;
  }
}

export type OpeningTarget =
  /** A canvas we printed ourselves, priced off its finished size. */
  | { kind: "canvas"; areaSqIn: number | null }
  /** A bag of thread we packed: the skeins in it, plus the hardware. */
  | { kind: "kit"; skeinCount: number | null }
  /** Loose skeins, in InventoryItem or in the retail bin. */
  | { kind: "thread" }
  /** Anything else bought in. Only loose thread has a derivable rate. */
  | { kind: "supply"; looseThread: boolean };

/**
 * The date opening stock is recorded as having arrived.
 *
 * Stock with no invoice is stock that was ALREADY THERE — canvases printed
 * before the costing tables existed, bags packed in-house, loose thread. So it
 * is dated at the start of the business rather than at the moment somebody
 * happens to press the button, which is what this used to do.
 *
 * Two things went wrong with "now". A layer dated today is excluded from any
 * count taken as of an earlier date, so a 31 December valuation run in January
 * silently omitted the opening stock it was run to include. And FIFO sorts by
 * `receivedAt`, so dating opening stock last made the newest cost layer the
 * first one consumed — backwards for the oldest stock in the building.
 *
 * Callers may pass their own date. This is only the default.
 */
export const OPENING_STOCK_DAY = "2026-01-01";

/**
 * What an "opening" layer should cost per unit when there is no invoice.
 *
 * Returns null when the rate cannot be derived rather than falling back to
 * something plausible: a wrong opening rate is indistinguishable from a right
 * one once it is written, and it values stock on the tax return. A null means
 * somebody has to type a number.
 *
 * These are OUR costs, not a supplier's. A canvas we printed cost us the blank
 * and the ink, which is what the pricing tiers model; a bag we packed cost us
 * its skeins plus the needles, threader and bag.
 */
export function defaultOpeningUnitCost(
  target: OpeningTarget,
  s: OpeningRateSettings,
): number | null {
  switch (target.kind) {
    case "canvas": {
      if (target.areaSqIn == null || !(target.areaSqIn > 0)) return null;
      return round2(canvasTierCost(canvasTierFor(target.areaSqIn, s), s));
    }
    case "kit": {
      // 0 skeins is not a free kit, it is a design whose summary was never
      // computed. The hardware alone would understate it by the whole thread
      // cost, which is most of a bag.
      if (target.skeinCount == null || target.skeinCount <= 0) return null;
      return round2(target.skeinCount * s.skeinCost + s.kitHardwareCost);
    }
    case "thread":
      return round2(s.skeinCost);
    case "supply":
      return target.looseThread ? round2(s.skeinCost) : null;
  }
}

/* -------------------------------------------------------------------------- */
/* FIFO valuation                                                             */
/* -------------------------------------------------------------------------- */

export interface Layer {
  id: string;
  quantity: number;
  remaining: number;
  landedUnitCost: number;
  receivedAt: Date;
  estimated: boolean;
}

export interface Valuation {
  /** Units the layers can still account for. */
  coveredUnits: number;
  /** Units on hand that no layer covers — bought before costing began, or
   *  never entered. Valued at nothing, and reported, never guessed at. */
  uncoveredUnits: number;
  value: number;
  /** True if any layer used was itself an estimate. */
  estimated: boolean;
}

/**
 * Value `onHand` units against layers, oldest first.
 *
 * Deliberately tolerates having fewer layer units than on-hand units: this
 * business ran for most of a year before any cost was recorded, so most
 * products will be partly uncovered for a long time. Reporting the shortfall
 * is honest; spreading an average over it to make the total look complete is
 * not.
 */
export function valueFifo(onHand: number, layers: Layer[]): Valuation {
  if (onHand <= 0) return { coveredUnits: 0, uncoveredUnits: 0, value: 0, estimated: false };

  const ordered = [...layers].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  let left = onHand;
  let value = 0;
  let estimated = false;

  for (const l of ordered) {
    if (left <= 0) break;
    const take = Math.min(left, l.remaining);
    if (take <= 0) continue;
    value += take * l.landedUnitCost;
    if (l.estimated) estimated = true;
    left -= take;
  }

  return {
    coveredUnits: onHand - left,
    uncoveredUnits: left,
    value: round2(value),
    estimated,
  };
}

/**
 * Cost of a number of units consumed, oldest layers first.
 *
 * Returns which layers to decrement so the caller can do it in its own
 * transaction — this function does not write.
 */
/**
 * The same stock priced from the NEWEST layers instead of the oldest.
 *
 * Not an alternative accounting method — it is a check on this one. `valueFifo`
 * walks layers oldest-first, which is only the FIFO ending value once
 * consumption has been applied to the early layers; until something decrements
 * `remaining`, every layer is still full and the oldest prices win. Where
 * costs have risen since, that understates what is on the shelf.
 *
 * Reporting both says how much the answer depends on that, which is worth
 * knowing before a number goes on a tax return. The two agree exactly when one
 * layer covers everything, or when every layer carries the same rate.
 */
export function valueNewestFirst(onHand: number, layers: Layer[]): Valuation {
  if (onHand <= 0) return { coveredUnits: 0, uncoveredUnits: 0, value: 0, estimated: false };

  const ordered = [...layers].sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
  let left = onHand;
  let value = 0;
  let estimated = false;

  for (const l of ordered) {
    if (left <= 0) break;
    const take = Math.min(left, l.remaining);
    if (take <= 0) continue;
    value += take * l.landedUnitCost;
    if (l.estimated) estimated = true;
    left -= take;
  }

  return { coveredUnits: onHand - left, uncoveredUnits: left, value: round2(value), estimated };
}

export function consumeFifo(
  units: number,
  layers: Layer[],
): { cost: number; draws: { layerId: string; units: number; unitCost: number }[]; shortUnits: number } {
  const ordered = [...layers].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  const draws: { layerId: string; units: number; unitCost: number }[] = [];
  let left = Math.max(0, units);
  let cost = 0;

  for (const l of ordered) {
    if (left <= 0) break;
    const take = Math.min(left, l.remaining);
    if (take <= 0) continue;
    draws.push({ layerId: l.id, units: take, unitCost: l.landedUnitCost });
    cost += take * l.landedUnitCost;
    left -= take;
  }
  return { cost: round2(cost), draws, shortUnits: left };
}

/** Weighted average unit cost across layers — the same rows, read differently,
 *  so the costing method can change without a migration. */
export function weightedAverage(layers: Layer[]): number | null {
  const units = sum(layers.map((l) => l.remaining));
  if (units <= 0) return null;
  return round2(sum(layers.map((l) => l.remaining * l.landedUnitCost)) / units);
}

/* -------------------------------------------------------------------------- */
/* Periodic consumption                                                       */
/* -------------------------------------------------------------------------- */

export interface Consumption {
  received: number;
  onHand: number;
  /** received - onHand. Negative means we hold more than we ever bought,
   *  which is a data problem, not a negative sale — see `discrepancy`. */
  consumed: number;
  /** Set when onHand exceeds received: stock exists that no purchase explains
   *  (pre-costing stock, or a missing invoice). Flagged, never netted off. */
  discrepancy: number;
}

export function periodicConsumption(received: number, onHand: number): Consumption {
  const consumed = received - onHand;
  return {
    received,
    onHand,
    consumed: Math.max(0, consumed),
    discrepancy: consumed < 0 ? -consumed : 0,
  };
}

/**
 * Split consumption into what we can evidence and what we cannot.
 *
 * `shopifySold` comes from OrderDeduction, which is exact. `recordedManual` is
 * categorised removals. The remainder is `unaccounted` — real stock that left
 * with no record. It is reported on its own rather than assumed to be sales,
 * because calling it revenue-generating would overstate gross margin, and
 * calling it shrinkage would overstate waste. It is simply unknown.
 */
export function consumptionBreakdown(args: {
  consumed: number;
  shopifySold: number;
  recordedManual: number;
}): { shopifySold: number; recordedManual: number; unaccounted: number; overRecorded: number } {
  const known = args.shopifySold + args.recordedManual;
  return {
    shopifySold: args.shopifySold,
    recordedManual: args.recordedManual,
    unaccounted: Math.max(0, args.consumed - known),
    // More recorded than the count says left. Means a removal was logged that
    // never physically happened, or stock came back without being booked.
    overRecorded: Math.max(0, known - args.consumed),
  };
}

/* -------------------------------------------------------------------------- */
/* Loading layers                                                             */
/* -------------------------------------------------------------------------- */

type Db = PrismaClient | Prisma.TransactionClient;

export async function layersFor(db: Db, key: ItemKey, asOf?: Date): Promise<Layer[]> {
  const rows = await db.costLayer.findMany({
    where: {
      kind: key.kind,
      designId: key.designId ?? undefined,
      kitGroupId: key.kitGroupId ?? undefined,
      supplyId: key.supplyId ?? undefined,
      threadKey: key.threadKey ?? undefined,
      ...(asOf ? { receivedAt: { lte: asOf } } : {}),
    },
    orderBy: { receivedAt: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    quantity: r.quantity,
    remaining: r.remaining,
    landedUnitCost: r.landedUnitCost,
    receivedAt: r.receivedAt,
    estimated: r.estimated,
  }));
}
