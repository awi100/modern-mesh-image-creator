/**
 * "It's not at home — where else is it?"
 *
 * The Orders page is a picking list, and until now every row on it reported
 * exactly one number: what is at home. A row reading `0 / 3` with a red "-3
 * short" is the same display whether there is genuinely none anywhere, or 240
 * of them sitting at Andover — and the second is overwhelmingly the common
 * case now that stock is received into Andover in bulk. The only way to tell
 * the two apart was to leave the page and go and look.
 *
 * So when home cannot cover what the row owes, say what the tote and Andover
 * hold, and offer to bring some over.
 *
 * Deliberately pure and client-safe: the page, the three pull-list tabs and
 * the per-order item rows all render the same thing, and the only way four
 * copies of a rule stay in step is for there to be one copy. (Three copies of
 * the aggregation loop is exactly how the pull lists came to disagree with
 * their own headline — see order-pull-list.ts.)
 *
 * Nothing here moves anything. It decides what to SAY and what a "bring some
 * over" button would move; the writes go through the existing transfer paths
 * (`canvasMove` on /api/designs/[id], `andoverTransferDelta` /
 * `marketTransferDelta` on /api/supplies/[id]), which already clamp to the
 * source inside a locked transaction.
 */

/** Somewhere that is not home. Home is the destination, never a source here. */
export type ElsewhereLocation = "market" | "andover";

export const ELSEWHERE_LABEL: Record<ElsewhereLocation, string> = {
  market: "market tote",
  andover: "Andover",
};

export interface ElsewhereInput {
  /** On the shelf at home — what the row already shows. */
  home: number;
  /** In the craft-market tote. */
  market: number;
  /** In bulk at Andover. */
  andover: number;
  /** What this row owes across the orders being packed. */
  needed: number;
}

export interface ElsewhereOption {
  location: ElsewhereLocation;
  /** Units held there. */
  held: number;
  /**
   * What a "bring some over" click should move: the shortfall, capped at what
   * that location actually holds. Never more than is needed — this is a
   * picking list, not a restock, and over-fetching from the tote quietly
   * raids stock reserved for a market.
   */
  canMove: number;
}

export interface ElsewhereReport {
  /** Units home cannot cover. Always >= 1 when a report exists at all. */
  short: number;
  /** Locations holding at least one, tote first (it is the closer shelf). */
  options: ElsewhereOption[];
  /** True when tote + Andover between them cover the whole shortfall. */
  covered: boolean;
  /** Units still unaccounted for after both. 0 when `covered`. */
  stillShort: number;
}

const clamp = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);

/**
 * What to show beside a row whose home stock falls short.
 *
 * Returns null when home covers the need — the overwhelmingly normal case, and
 * a row that is fine should say nothing extra.
 *
 * Note the trigger is `home < needed`, not `home === 0`. A row needing 5 with
 * 2 at home has the identical problem and the identical answer, and splitting
 * the rule would mean a half-covered row silently hiding the 70 at Andover
 * that would finish it.
 *
 * A report is still returned when BOTH other locations are empty, with no
 * options. That is deliberate: "we looked, there are none anywhere" and "we
 * didn't look" must not render the same, or the absence of a line reads as a
 * missing feature rather than an answer.
 */
export function stockElsewhere(input: ElsewhereInput): ElsewhereReport | null {
  const home = clamp(input.home);
  const needed = clamp(input.needed);
  if (needed <= 0 || home >= needed) return null;

  const short = needed - home;
  const held: Record<ElsewhereLocation, number> = {
    market: clamp(input.market),
    andover: clamp(input.andover),
  };

  // Tote first, then Andover: the tote is in the building. A caller offering
  // both buttons shows them in this order, and `canMove` is budgeted in it, so
  // taking the tote's offer and then Andover's fetches the shortfall exactly
  // once rather than twice.
  const options: ElsewhereOption[] = [];
  let remaining = short;
  for (const location of ["market", "andover"] as const) {
    const h = held[location];
    if (h <= 0) continue;
    const canMove = Math.min(remaining, h);
    options.push({ location, held: h, canMove });
    remaining -= canMove;
  }

  return { short, options, covered: remaining === 0, stillShort: remaining };
}

/**
 * One line of prose for the report, e.g.
 * "3 short — 12 at Andover, 2 in the market tote".
 *
 * Here rather than in the component so it can be asserted in a test: the
 * numbers in this sentence are the ones she acts on.
 */
export function describeElsewhere(report: ElsewhereReport): string {
  if (report.options.length === 0) {
    return `${report.short} short — none in the market tote or at Andover either`;
  }
  // Read out largest holding first: what she wants to know is where the stock
  // IS, and the budgeting order above is about buttons, not about reading.
  const parts = [...report.options]
    .sort((a, b) => b.held - a.held)
    .map((o) => `${o.held} ${o.location === "andover" ? "at Andover" : "in the market tote"}`);
  const tail = report.covered ? "" : ` — still ${report.stillShort} short after both`;
  return `${report.short} short — ${parts.join(", ")}${tail}`;
}
