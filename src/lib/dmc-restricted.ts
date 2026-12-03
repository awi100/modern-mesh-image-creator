// Colours that take a deliberate "yes, I mean it" before they land on a design.
//
// This is NOT the same question as `dmc-availability.ts`, which asks whether
// DMC spins a colour in the thread we buy. These ARE buyable as Pearl Cotton
// Size 5 — 01 and 03 are two of the seven from DMC's newer 01-35 range that
// made it into the Size 5 line. The objection to them is practical, not
// physical, which is why they are gated rather than struck out:
//
//   - They are the thinnest part of the supply chain. The only reliable way
//     to buy them is DMC's own new-colours Size 5 bundle (SKU PERLEBUNDLE5);
//     general needlepoint shops that carry the classic range mostly do not
//     stock them. On 2 Dec 2026 we held 9 skeins of 03 and ZERO of 01, against
//     48 of 33 from the same range.
//   - They are near-neutral greys ("White Tin", "Medium Tin") with close
//     classic equivalents that are stocked everywhere, so the usual reason to
//     reach for one is that it sorted to the top of the picker — the two-digit
//     numbers lead the list — rather than that it was the colour wanted.
//
// So a confirmation, not a block: the designer who genuinely wants Medium Tin
// gets it in one extra click, and the one who hit it by accident finds out
// before the canvas is printed. Seven live designs already use 03 and three
// use 01; this gate is on CHOOSING a colour, so none of them is affected.
//
// Widening this list is cheap and reversible — it is a judgement about supply,
// not a fact about DMC — which is exactly why it lives apart from the
// availability table, where a wrong entry would be a false claim about what
// DMC manufactures.
//
// Internal-only, like `dmc-availability.ts`: not on the public-app sync list.

import { normalizeDmcNumber } from "./dmc-availability";

/** Colours that need an explicit confirmation before they can be selected. */
export const RESTRICTED_COLORS: ReadonlySet<string> = new Set(["01", "03"]);

/** Does choosing this colour need a confirmation first? */
export function isRestricted(dmcNumber: string): boolean {
  return RESTRICTED_COLORS.has(normalizeDmcNumber(dmcNumber));
}

/**
 * Why this colour is gated, for the confirmation panel.
 *
 * Returns null for an unrestricted colour, so a caller can use it as the test
 * as well as the message.
 */
export function restrictionReason(dmcNumber: string): string | null {
  if (!isRestricted(dmcNumber)) return null;
  return "One of DMC's newer colours. It is sold as Pearl Cotton Size 5, but only through DMC's own new-colours bundle — most shops that carry the classic range do not stock it, so restocking is slow.";
}

/** Which of these colours are gated? In the order given, de-duplicated. */
export function restrictedAmong(dmcNumbers: Iterable<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of dmcNumbers) {
    const n = normalizeDmcNumber(raw);
    if (seen.has(n)) continue;
    seen.add(n);
    if (isRestricted(n)) out.push(n);
  }
  return out;
}
