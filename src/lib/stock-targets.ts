// Single source of truth for restock thresholds.
//
// These numbers used to be redefined in four files (inventory page, restock,
// andover-pickup, tools hub) under three different names — they agreed only by
// luck. Import from here instead.
//
// "On hand" = Home + Market tote. Andover is bulk storage and is NOT on hand;
// you pick stock up from Andover to top on-hand back up.

export type StockKind = "canvas" | "kit" | "supply";

/**
 * House default per kind: how many we want on hand in Boston.
 *
 * Canvases and kits deliberately differ. A canvas is flat and stacks, so 30 of
 * a design costs nothing to keep at home; a kit is a bag of thread and takes
 * real shelf space, and there is a canvas behind every kit anyway — 10 is the
 * working number.
 */
export const TARGET_FOR: Record<StockKind, number> = {
  canvas: 30,
  kit: 10,
  supply: 10,
};

/**
 * How far below target counts as "low", as a fraction of the target.
 *
 * 2/3 reproduces the old pair of hardcoded numbers exactly (20 of 30) and now
 * scales to every other target rather than flagging a design that only wants
 * 10 for sitting at 12.
 */
export const LOW_RATIO = 2 / 3;

/** Below this, a canvas is flagged low and wants a pickup from Andover. */
export const LOW_ON_HAND = Math.round(TARGET_FOR.canvas * LOW_RATIO);

/**
 * The house default for a supply, derived from its name.
 *
 * Supplies have no single sensible number — you want 30 needle minders at home
 * and 10 project bags — so the default is per product type. Matching on the
 * name is deliberately the WEAK option: a rename in Shopify silently moves a
 * supply to a different default. That is tolerable here and nowhere else,
 * because the only thing this number does is pre-fill the "grab" box on the
 * pickup page. It never moves stock on its own, and `Supply.restockTarget`
 * pins an exact number that no rename can touch. (Contrast `resolveSupply`,
 * where a rename deducted from the wrong row — see CLAUDE.md.)
 */
export function defaultSupplyTarget(name: string | null | undefined): number {
  const n = (name ?? "").toLowerCase();
  // "Avocado Needle Minder", "Hot Dog Needle Minder", … — the biggest line we
  // carry and the one that sells in handfuls at a market.
  if (n.includes("needle minder") || n.includes("needleminder")) return 30;
  // "Blue Super Snip Scissors" and friends. Matched on "snip", not "scissors",
  // because the embroidery scissors are a different, slower product.
  if (n.includes("snip")) return 25;
  return TARGET_FOR.supply;
}

/**
 * The target that actually applies, honouring an item's own override.
 *
 * `override` is Design.restockTarget (canvas), Design.kitRestockTarget (kit) or
 * Supply.restockTarget. null/undefined means "use the house default", so most
 * rows need no per-row data at all and changing a default still moves them.
 * 0 is a real value (want none in Boston) and is NOT treated as absent.
 *
 * `name` is only read for supplies, to pick the per-product-type default.
 */
export function targetFor(
  kind: StockKind,
  override?: number | null,
  name?: string | null,
): number {
  if (override !== null && override !== undefined) return override;
  return kind === "supply" ? defaultSupplyTarget(name) : TARGET_FOR[kind];
}

/**
 * Suggested pickup quantity: enough to reach the target, capped by what's
 * actually at Andover.
 */
export function suggestPickup(
  kind: StockKind,
  andover: number,
  onHand: number,
  override?: number | null,
  name?: string | null,
): number {
  const target = targetFor(kind, override, name);
  return Math.min(andover, Math.max(0, target - onHand));
}

/** True when on-hand is low enough to be worth flagging for this kind. */
export function isLowOnHand(
  kind: StockKind,
  onHand: number,
  override?: number | null,
  name?: string | null,
): boolean {
  const target = targetFor(kind, override, name);
  // A target of 0 means "keep none here", so nothing can be below it.
  if (target <= 0) return false;
  return onHand < Math.round(target * LOW_RATIO);
}
