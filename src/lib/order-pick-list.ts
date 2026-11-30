/**
 * Which orders count when you are standing at the shelf pulling stock.
 *
 * An order drops off the pick list for one of two reasons:
 *
 *  - it is **already deducted** (`locallyFulfilled`), so its canvases and kits
 *    have physically left and counting them again would double-pull; or
 *  - it is **deliberately skipped** (`excludedAt`) — a wholesale order waiting
 *    on a ship date, say. The units are still owed, but not today.
 *
 * Both exclusions have to be applied in the same two places or the page
 * contradicts itself, which is why this lives here instead of being written
 * inline each time:
 *
 *  1. **The demand totals.** Every item row reads `canvasPrinted/needed`, where
 *     `needed` is summed across every design in every open order. One 30-unit
 *     wholesale order turns that row red with "need 25" on designs there is
 *     plenty of — for every other order on the page, not just its own.
 *  2. **The fulfillable calculation**, which hands out inventory oldest-first.
 *     A skipped order left in the queue consumes stock before the orders behind
 *     it, so they report as unfulfillable against canvases that are sitting on
 *     the shelf.
 *
 * Skipping is local bookkeeping and says nothing about the order in Shopify.
 * Sync and fulfill both ignore `excludedAt`, so a skipped order that really
 * does ship is still recorded normally.
 */

/** The parts of an order that decide whether it is still to be pulled. */
export interface PickListOrder {
  locallyFulfilled: boolean;
  excludedAt: string | Date | null;
}

/** Has this order been deliberately left off the pick list? */
export function isSkipped(order: Pick<PickListOrder, "excludedAt">): boolean {
  return order.excludedAt != null;
}

/**
 * Is this one order still to be pulled: not yet deducted, and not skipped?
 *
 * The per-order form, for a caller walking orders one at a time rather than
 * filtering a list — the API route building its totals as it goes. Both halves
 * matter and the route had only the second: an order already deducted kept
 * inflating the headline "Canvases x/y" she pulls against, because its stock
 * has physically left but its demand was still being counted.
 */
export function isOnPickList(order: PickListOrder): boolean {
  return !order.locallyFulfilled && !isSkipped(order);
}

/**
 * The orders still to be pulled: not yet deducted, and not skipped.
 *
 * Use this rather than filtering on `locallyFulfilled` alone — that was the
 * whole filter before skipping existed, so a bare `!o.locallyFulfilled` is the
 * shape of the bug this replaces.
 */
export function onPickList<T extends PickListOrder>(orders: readonly T[]): T[] {
  return orders.filter(isOnPickList);
}

/** The parts of an order that decide whether there is anything to pack. */
export interface PackableOrder {
  items: readonly { itemType: string }[];
}

/**
 * Is there nothing on this order to pull off a shelf?
 *
 * An order whose every line is a service or credit — an event ticket, a class,
 * a gift card — is a real sale and real money, but it is not a packing job.
 * It has no canvas, no kit, no bag; the Fulfill button on it deducts nothing.
 *
 * It used to render a card anyway, which is how the Orders page came to show
 * ten "Redgate x Modern Mesh Event" sign-ups on 30 Nov 2026 among the orders
 * being packed that day. They belong on the **Other** tab, which lists exactly
 * these lines with their order numbers, and that is where they still are: this
 * keeps them off the picking list, it does not hide them from the page.
 *
 * `items.length > 0` guards the empty case deliberately. An order with no
 * lines at all is not "nothing to pack", it is a row we failed to read — the
 * bare `ShopifyOrder` rows written for the nine hand-built draft orders have
 * no line items on purpose — and dropping those silently is the wrong
 * direction to fail in.
 */
export function hasNothingToPack(order: PackableOrder): boolean {
  return order.items.length > 0 && order.items.every((i) => i.itemType === "other");
}

/**
 * The orders that are actually a packing job.
 *
 * Use this for the order cards and the headline order count. The Canvases,
 * Kits and Supplies tabs need no filter of their own — they aggregate items by
 * type and a service line is never one of theirs — but the card list and the
 * "N/M orders fillable" figure both count whole orders, and an order with
 * nothing in it to pull is not one of the M.
 */
export function packableOrders<T extends PackableOrder>(orders: readonly T[]): T[] {
  return orders.filter((o) => !hasNothingToPack(o));
}
