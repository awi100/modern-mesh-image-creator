/**
 * The two halves of an event's stock.
 *
 * A sip-and-stitch takes two different things off the shelf, and they leave at
 * two different moments: the canvases are pulled and printed days ahead, the
 * bags of thread are often made the night before. The confirmation used to be
 * one all-or-nothing press, so deducting the canvases early meant either
 * deducting kits that did not exist yet or never deducting them at all — the
 * only route forward from a canvas-only confirmation was undoing the whole
 * event and starting again.
 *
 * So each half is confirmed, and undone, on its own. Pure and tested: the
 * routes supply the event row and get back what is deducted, what `state`
 * should now say, and what to call each half on screen.
 */

export type StockPart = "canvas" | "kits";

export const STOCK_PARTS: readonly StockPart[] = ["canvas", "kits"] as const;

/** When each half came off, or null while it is still on the shelf. */
export interface PartTimes<T = Date> {
  canvas: T | null;
  kits: T | null;
}

/**
 * A part name off a query string or request body.
 *
 * Returns null for anything else, INCLUDING an absent one: a caller that means
 * "both halves" has to say so itself. Defaulting a missing part to one of them
 * is how a request meaning "undo everything" quietly undoes half.
 */
export function parseStockPart(raw: unknown): StockPart | null {
  return raw === "canvas" || raw === "kits" ? raw : null;
}

/** Fields of a `TicketTailorEvent` row this module reads. */
export interface PartEventFields {
  canvasConfirmedAt: Date | null;
  kitsConfirmedAt: Date | null;
}

export function partTimes(event: PartEventFields): PartTimes {
  return { canvas: event.canvasConfirmedAt, kits: event.kitsConfirmedAt };
}

export function isDeducted<T>(parts: PartTimes<T>, part: StockPart): boolean {
  return parts[part] != null;
}

export function anyDeducted<T>(parts: PartTimes<T>): boolean {
  return STOCK_PARTS.some((p) => isDeducted(parts, p));
}

export function allDeducted<T>(parts: PartTimes<T>): boolean {
  return STOCK_PARTS.every((p) => isDeducted(parts, p));
}

/** The halves still on the shelf, in a fixed order, for listing them. */
export function pendingParts<T>(parts: PartTimes<T>): StockPart[] {
  return STOCK_PARTS.filter((p) => !isDeducted(parts, p));
}

/** The same `parts` with one half cleared — what an undo of that half leaves. */
export function withoutPart<T>(parts: PartTimes<T>, part: StockPart): PartTimes<T> {
  return { ...parts, [part]: null };
}

/**
 * What `state` should say once `parts` is the truth.
 *
 * "confirmed" means SOMETHING has been deducted, not everything. Every check
 * that cares — a void after the fact, a late signup, an override that moved —
 * is about stock that has already left the shelf, and a canvas deducted
 * without its kit has already left. An event with both halves put back drops
 * to "historical" if it has already happened, which is what re-arms the
 * double-count warning.
 */
export function stateFor<T>(
  parts: PartTimes<T>,
  opts: { startsAt: Date; now: Date },
): "open" | "historical" | "confirmed" {
  if (anyDeducted(parts)) return "confirmed";
  return opts.startsAt < opts.now ? "historical" : "open";
}

/** The first moment any stock moved — what `confirmedAt` records. */
export function firstDeductedAt(parts: PartTimes<Date>): Date | null {
  const times = STOCK_PARTS.map((p) => parts[p]).filter((t): t is Date => t != null);
  if (times.length === 0) return null;
  return times.reduce((a, b) => (a <= b ? a : b));
}

/** "canvas" / "canvases" / "kit" / "kits", counted. */
export function partNoun(part: StockPart, n: number): string {
  if (part === "kits") return n === 1 ? "kit" : "kits";
  return n === 1 ? "canvas" : "canvases";
}

/** Plain-language name of a half, for a button or a heading. */
export const PART_TITLE: Record<StockPart, string> = {
  canvas: "Canvases",
  kits: "Kits",
};

/**
 * Whether a ticket has a row of this half.
 *
 * Rows are single-purpose, so the requested count identifies the half: a
 * canvas row always asks for 1 canvas and 0 kits. Checking `requested` rather
 * than `deducted` is deliberate — a row that ran out and deducted nothing is
 * still a record that this half was handled for that ticket, and treating it
 * as missing would offer to deduct it a second time.
 */
export function rowIsPart(
  row: { canvasRequested: number; kitsRequested: number },
  part: StockPart,
): boolean {
  return part === "canvas" ? row.canvasRequested > 0 : row.kitsRequested > 0;
}
