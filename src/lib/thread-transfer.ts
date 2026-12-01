/**
 * Moving skeins between the kit pile and the retail bin.
 *
 * Thread is held in two places on purpose. `InventoryItem.skeins` is the
 * thread kit-building reads — stock alerts, bobbin analysis, the reorder page
 * and the kit requirements all size themselves from it. `Supply.quantity` is
 * the retail bin a Shopify order draws on. They are two physical piles, not
 * two views of one, which is the same arrangement the market tote already has:
 * stock moves there by an explicit transfer and never drifts there by itself.
 *
 * That makes this function the only place the two numbers are allowed to
 * change together, and conservation is the whole point. If a transfer could
 * increment one side without decrementing the other it would invent skeins,
 * and the inventing direction is the dangerous one: kit planning would size a
 * thread order against skeins that are sitting in a retail bin, or worse,
 * against skeins that have already been sold and posted.
 *
 * Pure, so the clamp can be tested rather than reasoned about — the lesson
 * `drawFrom` and `planSupplyRestore` were both written down after.
 */

export interface ThreadTransferInput {
  /** Positive: kit pile -> retail bin. Negative: retail bin -> kit pile. */
  requested: number;
  /** `InventoryItem.skeins` — the kit pile. */
  skeins: number;
  /** `Supply.quantity` — the retail bin. */
  retail: number;
}

export interface ThreadTransferPlan {
  /** Signed units actually moved, after clamping to the source pile. */
  moved: number;
  /** What `InventoryItem.skeins` becomes. */
  skeins: number;
  /** What `Supply.quantity` becomes. */
  retail: number;
  /** Units of the request the source could not cover. Never negative. */
  short: number;
}

/** Floor to a non-negative whole number; a NaN or a negative count reads 0. */
const clamp = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);

export function planThreadTransfer(input: ThreadTransferInput): ThreadTransferPlan {
  const skeins = clamp(input.skeins);
  const retail = clamp(input.retail);
  const requested = Number.isFinite(input.requested) ? Math.trunc(input.requested) : 0;

  // Clamp to the SOURCE pile, never the destination: you can only move what is
  // actually there. The clamp is what keeps the two sides summing to the same
  // total before and after.
  const moved =
    requested >= 0
      ? Math.min(requested, skeins)
      : -Math.min(-requested, retail);

  return {
    moved,
    skeins: skeins - moved,
    retail: retail + moved,
    short: Math.abs(requested) - Math.abs(moved),
  };
}
