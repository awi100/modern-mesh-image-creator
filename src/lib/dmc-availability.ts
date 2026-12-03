// Which DMC colours can we actually BUY as Pearl Cotton Size 5?
//
// The palette (`dmc-pearl-cotton.ts`) is DMC's colour LIBRARY: 480 entries,
// every colour in both public reference datasets plus the 35 newer ones
// numbered 01-35. That breadth is deliberate and worth keeping — it is the
// reference for what a colour looks like, and a design may legitimately name
// one before anyone works out how to source it.
//
// Being in the library is not the same as being buyable. DMC introduced the
// 01-35 range for STRANDED COTTON, and only part of it was ever spun as Pearl
// Cotton Size 5 — the thread this business actually buys for every kit (see
// the mesh/thread table in CLAUDE.md). The rest can be chosen in the editor,
// drawn, and printed on a canvas that can then never be kitted, because the
// thread does not exist in that form.
//
// That is not hypothetical. On 2 Dec 2026, four live designs were using
// colours from this range that cannot be bought as Size 5: Dunkin Terrier
// (04), Lightning Intro Kit (19), an untitled 18ct design (23) and Acorn
// Street Cityscape (27).
//
// EVIDENCE for the seven that ARE available
// -----------------------------------------
// DMC's own Pearl Cotton Size 5 "new colours" bundle (SKU PERLEBUNDLE5) is
// 12 skeins: 01, 03, 30, 32, 33, 34, 35 from this range, plus the classic
// 3799, 3844, 3846, 3847, 3865. Needlepoint shops that carry Size 5 list the
// same subset and no others from 01-35.
//
// Our own inventory agrees, which is the strongest evidence here because it
// is thread someone physically bought: of this range we hold 01, 03 and 33
// and nothing else — all three inside the seven.
//
// WHAT THIS FILE DELIBERATELY DOES NOT CLAIM
// ------------------------------------------
// The classic range (150-3866, B5200, BLANC, ECRU) is reported `unverified`,
// NOT `available`. DMC's Size 5 line is narrower than its floss line there
// too, but no catalogue to hand settles which classic numbers are missing,
// and guessing would be worse than silence: a wrong "cannot be bought" on a
// colour sitting in a live design would send someone to re-colour a design
// that was fine. `unverified` reads as "no claim", the UI leaves it unmarked,
// and the behaviour is exactly what it was before this file existed.
//
// Narrowing that gap is a catalogue question, not a code one — the same shape
// of work as measuring a skein for `dmc-measured.ts`.
//
// GATE EVERY WARNING ON `needsThreadInventory()`
// ----------------------------------------------
// This answers "can WE buy it", so it only means anything for a design whose
// thread we buy. A sourced 13ct intro kit arrives from the supplier with the
// thread already packed (see `sourcing.ts`), so whether DMC spins a colour as
// Pearl Cotton Size 5 is not a constraint on us there.
//
// That is not a hypothetical either: the live Lightning Intro Kit is 13ct,
// uses DMC 19, and had 49 canvases and 85 kits on the shelf when this was
// written. `sourcing.ts` names 19 as one of the seven colours that exist in
// the catalogue ONLY because sourced kits use them, so an ungated warning
// fires first and loudest on exactly the design it cannot apply to.
//
// The functions here deliberately do not take a mesh count — "is this colour
// buyable" and "does this design buy thread" are separate questions, and
// folding them together would make the table above untestable on its own.
// The caller combines them.
//
// Like `dmc-provenance.ts`, this is a derived statement ABOUT the palette
// rather than part of it, so it is internal-only and NOT on the sync list.

/**
 * - `available`   — positively evidenced as sold in Pearl Cotton Size 5.
 * - `unavailable` — positively evidenced as NOT sold in Pearl Cotton Size 5.
 * - `unverified`  — no claim either way. The default, and most of the palette.
 */
export type ThreadAvailability = "available" | "unavailable" | "unverified";

/** The 01-35 numbers DMC spins as Pearl Cotton Size 5. See the evidence above. */
export const NEW_RANGE_IN_PEARL_5: ReadonlySet<string> = new Set([
  "01", "03", "30", "32", "33", "34", "35",
]);

/**
 * Normalise a DMC number for lookup.
 *
 * The palette zero-pads the new range ("01", not "1"), but a number arriving
 * from a stored design, a CSV or a hand-typed field may not. Returns the
 * padded form for anything in 1-35, and the input untouched otherwise.
 *
 * A length check keeps "300" out of it: a one- or two-digit number is
 * unambiguously the new range, because the classic numbers start at 150.
 */
export function normalizeDmcNumber(dmcNumber: string): string {
  const trimmed = dmcNumber.trim();
  if (!/^\d{1,2}$/.test(trimmed)) return trimmed;
  const n = Number(trimmed);
  if (n < 1 || n > 35) return trimmed;
  return String(n).padStart(2, "0");
}

/**
 * Is this one of DMC's newer 01-35 colours?
 *
 * The VALUE decides, not the two-digit shape: "36" and "00" are two digits
 * and neither is in the range, and treating shape as membership would have
 * reported a made-up number as a real colour with a real availability.
 */
export function isNewRange(dmcNumber: string): boolean {
  const n = normalizeDmcNumber(dmcNumber);
  if (!/^\d{2}$/.test(n)) return false;
  const value = Number(n);
  return value >= 1 && value <= 35;
}

/** Can this colour be bought as Pearl Cotton Size 5? */
export function availabilityInPearl5(dmcNumber: string): ThreadAvailability {
  const n = normalizeDmcNumber(dmcNumber);
  if (!isNewRange(n)) return "unverified";
  return NEW_RANGE_IN_PEARL_5.has(n) ? "available" : "unavailable";
}

/**
 * Known NOT to be buyable as Size 5 — the only state the UI warns about.
 *
 * Deliberately false for `unverified`: an unmarked colour means "we have not
 * checked", never "we checked and it is fine".
 */
export function isUnbuyableInPearl5(dmcNumber: string): boolean {
  return availabilityInPearl5(dmcNumber) === "unavailable";
}

/** Every 01-35 number that cannot be bought as Size 5: 02, 04-29, 31. */
export const UNAVAILABLE_IN_PEARL_5: readonly string[] = Array.from(
  { length: 35 },
  (_, i) => String(i + 1).padStart(2, "0"),
).filter((n) => !NEW_RANGE_IN_PEARL_5.has(n));

/**
 * Which of these colours cannot be bought as Size 5?
 *
 * Returns them in the order given, de-duplicated, so a caller can put them
 * straight into a message without sorting a Set back into a sentence.
 */
export function unbuyableAmong(dmcNumbers: Iterable<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of dmcNumbers) {
    const n = normalizeDmcNumber(raw);
    if (seen.has(n)) continue;
    seen.add(n);
    if (isUnbuyableInPearl5(n)) out.push(n);
  }
  return out;
}

/** One sentence for a tooltip or a warning strip. */
export function availabilityNote(dmcNumber: string): string | null {
  switch (availabilityInPearl5(dmcNumber)) {
    case "unavailable":
      return "DMC does not make this colour in Pearl Cotton Size 5 — it is stranded cotton only, so a kit cannot be packed with it.";
    case "available":
      return "Sold as Pearl Cotton Size 5.";
    default:
      return null;
  }
}
