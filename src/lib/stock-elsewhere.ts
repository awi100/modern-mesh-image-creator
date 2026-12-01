/**
 * "0 at home" — but is there really none, or are there 70 at Andover?
 *
 * A row on the Orders page shows what it owes against what is at home, and
 * home is only one of three places stock lives. The same question is asked by
 * four surfaces (the Canvases, Kits and Supplies pull-list tabs, and the
 * per-order item rows), so the decision of whether to say anything, and what
 * the shortfall is, lives here rather than being written out four times —
 * `order-pull-list.ts` exists because three copies of one aggregation loop had
 * already drifted apart.
 *
 * Two deliberate behaviours:
 *
 *  - It triggers on `home < needed`, not `home === 0`. One canvas at home
 *    against an order for three is just as short as none, and the 70 at
 *    Andover are just as relevant.
 *  - A report with nothing anywhere else still renders. "We looked, there are
 *    none" has to be distinguishable from a row that was never asked — a blank
 *    where the line should be reads as the latter.
 *
 * This used to also budget a "bring N over" button per location. The buttons
 * are gone: moving stock between two real places is done on the counts
 * themselves, with the same +/- steppers every other inventory surface uses,
 * so the control means one thing everywhere. All that is left to decide is
 * whether to show the line and what to say on it.
 */

export interface ElsewhereInput {
  /** Stock at home: `canvasPrinted`, `kitsReady`, or `Supply.quantity`. */
  home: number;
  /** In the craft-market tote. */
  market: number;
  /** In bulk at Andover. */
  andover: number;
  /** What this row owes across the orders being packed. */
  needed: number;
}

export interface ElsewhereReport {
  /** How many more than home holds this row owes. Always > 0. */
  short: number;
  market: number;
  andover: number;
  /** market + andover — what exists outside home. */
  elsewhere: number;
  /** Whether the tote and Andover together could cover the shortfall. */
  covered: boolean;
  /** What would still be missing after taking everything elsewhere. */
  stillShort: number;
}

/** Floor to a non-negative whole number; a NaN or negative count reads 0. */
const clamp = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);

/**
 * What to say under a row, or null when there is nothing to say.
 *
 * Null means home covers it (or the row owes nothing) — the caller renders
 * nothing at all, which is the common case and must stay silent.
 */
export function stockElsewhere(input: ElsewhereInput): ElsewhereReport | null {
  const home = clamp(input.home);
  const needed = clamp(input.needed);
  if (needed <= 0 || home >= needed) return null;

  const short = needed - home;
  const market = clamp(input.market);
  const andover = clamp(input.andover);
  const elsewhere = market + andover;

  return {
    short,
    market,
    andover,
    elsewhere,
    covered: elsewhere >= short,
    stillShort: Math.max(0, short - elsewhere),
  };
}

/** One-line summary, for a tooltip or a test. */
export function describeElsewhere(report: ElsewhereReport): string {
  if (report.elsewhere === 0) return `${report.short} short, none in the tote or at Andover`;
  const parts: string[] = [];
  if (report.market > 0) parts.push(`${report.market} in the tote`);
  if (report.andover > 0) parts.push(`${report.andover} at Andover`);
  const where = parts.join(", ");
  return report.covered
    ? `${report.short} short — ${where}`
    : `${report.short} short — ${where}, still ${report.stillShort} short`;
}
