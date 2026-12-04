/**
 * Reorder analysis, shared by canvases, kits and supplies.
 *
 * The decision is NOT "how many are left" — it's "will we run out before a new
 * order can arrive". Measure the recent sales rate (units/week over a trailing
 * window), divide what we own by that rate to get weeks-of-supply, and compare
 * against the supplier lead time. A slow seller with few left can be fine (huge
 * weeks-of-supply); a fast seller with plenty left can still need ordering now
 * (runs out during the lead time).
 *
 * The arithmetic is identical for all three kinds. Only the two inputs differ —
 * what we own, and what sold — so they live in the route and the sums live
 * here, pure and tested. This file was extracted from the canvas-only route;
 * kits and supplies were added by supplying different inputs, not by copying
 * the formula, because three copies is three chances to fix two of them.
 */

export type ReorderStatus = "reorder_now" | "reorder_soon" | "ok" | "no_sales";
export type ReorderKind = "canvas" | "kit" | "supply";

/** Trailing window for the sales-rate estimate. */
export const WINDOW_DAYS = 90;

/**
 * How long an order takes to arrive, per kind. These are different suppliers:
 * canvases are printed by Sanhome, kits are assembled by Diversified (the
 * kit-order planner has used ~3 months for years), and supplies come from
 * whoever stocks them. One shared default would be wrong for two of the three,
 * and a lead time that is too short is the dangerous direction — it flags
 * nothing until the shelf is already empty.
 */
export const DEFAULT_LEAD_WEEKS: Record<ReorderKind, number> = {
  canvas: 6,
  kit: 13,
  supply: 6,
};

/**
 * Weeks of cover we want left ON TOP of the lead time before we're comfortable.
 * Deliberately generous: being early on a reorder costs warehouse space, being
 * late costs a stockout on something that was selling.
 */
export const DEFAULT_SAFETY_WEEKS = 10;

/** How long a reorder should last before ordering again. */
export const DEFAULT_TARGET_MONTHS = 6;
export const WEEKS_PER_MONTH = 4.345;

// Below these we don't trust the rate enough to raise an urgent flag.
export const MIN_UNITS_FOR_CONFIDENCE = 4;
export const MIN_DAYS_FOR_CONFIDENCE = 21;

export interface ReorderParams {
  leadWeeks: number;
  safetyWeeks: number;
  /** Weeks of stock a delivered order should leave behind. */
  targetCoverWeeks: number;
}

export interface ReorderInput {
  /** Everything we own, in every location. See the note on `stock` below. */
  stock: number;
  /** Units sold inside the window. */
  units: number;
  /** Days the rate is averaged over — never more than the item has existed. */
  effectiveDays: number;
}

export interface ReorderResult {
  weeklyVelocity: number;
  /** null = nothing sold, so cover is effectively infinite. */
  weeksOfSupply: number | null;
  status: ReorderStatus;
  suggestedQty: number;
  lowConfidence: boolean;
}

/**
 * Clamp a query-string number into a sane range, falling back to a default.
 *
 * Absent and unparseable both fall back; a parseable 0 does NOT, because
 * `safetyWeeks=0` ("flag only what runs out inside the lead time") is a real
 * choice and `min` is what decides whether a kind accepts it.
 */
export function clampParam(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Days the rate should be averaged over: the window, but never longer than the
 * item has existed, so a two-week-old design isn't averaged over 90 days and
 * made to look like a slow seller.
 *
 * `minDays` is the floor, and supplies need one. A design's `createdAt` really
 * is when it started selling; a Supply row's is when somebody added the row to
 * THIS app, which can be years after the product first sold — the 43 loose-
 * thread rows were seeded on 1 Dec 2026. Without a floor, one sale through a
 * two-day-old row reads as 3.5/wk and asks for a hundred-odd units, and that
 * figure lands in the headline total she orders against. The floor caps the
 * extrapolation at a bit over 4x; `lowConfidence` still badges the row.
 */
export function effectiveDays(createdAt: Date, now: Date, windowDays = WINDOW_DAYS, minDays = 1): number {
  const ageDays = Math.max(1, (now.getTime() - createdAt.getTime()) / (24 * 60 * 60 * 1000));
  return Math.min(windowDays, Math.max(minDays, ageDays));
}

export function analyse(input: ReorderInput, params: ReorderParams): ReorderResult {
  const { leadWeeks, safetyWeeks, targetCoverWeeks } = params;
  const days = Math.max(1, input.effectiveDays);
  const weeklyVelocity = input.units / (days / 7);

  const weeksOfSupply = weeklyVelocity > 0 ? input.stock / weeklyVelocity : null;
  const reorderPointWeeks = leadWeeks + safetyWeeks;

  let status: ReorderStatus;
  if (weeksOfSupply === null) {
    status = "no_sales";
  } else if (weeksOfSupply <= leadWeeks) {
    status = "reorder_now";
  } else if (weeksOfSupply <= reorderPointWeeks) {
    status = "reorder_soon";
  } else {
    status = "ok";
  }

  // Order enough that, once it arrives (after the lead time), there's about
  // `targetCoverWeeks` of stock left — so you don't have to reorder again for
  // roughly that long. Covers sales during the lead time plus the cushion.
  const targetUnits = Math.ceil(weeklyVelocity * (leadWeeks + targetCoverWeeks));
  const suggestedQty = weeklyVelocity > 0 ? Math.max(0, targetUnits - input.stock) : 0;

  return {
    weeklyVelocity: Math.round(weeklyVelocity * 100) / 100,
    weeksOfSupply: weeksOfSupply === null ? null : Math.round(weeksOfSupply * 10) / 10,
    status,
    suggestedQty,
    lowConfidence: input.units < MIN_UNITS_FOR_CONFIDENCE || days < MIN_DAYS_FOR_CONFIDENCE,
  };
}

/**
 * One row of the list, identical in shape for all three kinds so the page
 * renders them with one component. Defined here rather than in the route so
 * the two ends cannot drift.
 */
export interface ReorderRow extends ReorderResult {
  kind: ReorderKind;
  /** The record to act on. For a shared kit pool, any member: kit writes route to the group. */
  id: string;
  /** Unique across kinds and pools — the React key. */
  key: string;
  name: string;
  /** Second line: the members of a kit pool, or what a thread row actually is. */
  subtitle: string | null;
  href: string;
  previewImageUrl: string | null;
  meshCount: number | null;
  /** EVERYTHING we own, Andover included — see the note in the route. */
  stock: number;
  here: number;
  market: number;
  andover: number;
  unitsInWindow: number;
  totalSold: number;
}

/**
 * Supplies that exist only so historical order lines keep resolving.
 *
 * "Project Bag (retired)" is the dead row from the Shopify rename (see
 * CLAUDE.md): 174 order lines point at it by id, so it can never be deleted,
 * and the title collision sold 122 bags through it before the matcher was
 * fixed on 18 Nov 2026. Left in, it is the single loudest "reorder now" on the
 * supplies list — 122 bags of a product that does not exist.
 *
 * This matches on the name, which is weak. It is acceptable HERE and nowhere
 * else: the worst case is a row showing or not showing on a buying screen,
 * never stock moving off the wrong row the way a bad `resolveSupply` match
 * does. A real `Supply.retiredAt` column would be better and is the thing to
 * add if this ever needs to hide a row that is not named for it.
 */
export function isRetiredSupply(name: string): boolean {
  return /\(retired\)\s*$/i.test(name.trim());
}

export function needsReorder(status: ReorderStatus): boolean {
  return status === "reorder_now" || status === "reorder_soon";
}

/** The headline counts for one kind's list. */
export function summarise<T extends { status: ReorderStatus; suggestedQty: number }>(rows: T[]) {
  return {
    total: rows.length,
    reorderNow: rows.filter((r) => r.status === "reorder_now").length,
    reorderSoon: rows.filter((r) => r.status === "reorder_soon").length,
    ok: rows.filter((r) => r.status === "ok").length,
    noSales: rows.filter((r) => r.status === "no_sales").length,
    totalUnitsToOrder: rows.reduce((s, r) => s + (needsReorder(r.status) ? r.suggestedQty : 0), 0),
  };
}

const STATUS_ORDER: Record<ReorderStatus, number> = {
  reorder_now: 0,
  reorder_soon: 1,
  ok: 2,
  no_sales: 3,
};

/** Most urgent first; within a status, soonest to run out, then fastest seller. */
export function sortRows<T extends { status: ReorderStatus; weeksOfSupply: number | null; weeklyVelocity: number }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    if (STATUS_ORDER[a.status] !== STATUS_ORDER[b.status]) {
      return STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    }
    const wa = a.weeksOfSupply ?? Number.POSITIVE_INFINITY;
    const wb = b.weeksOfSupply ?? Number.POSITIVE_INFINITY;
    if (wa !== wb) return wa - wb;
    return b.weeklyVelocity - a.weeklyVelocity;
  });
}
