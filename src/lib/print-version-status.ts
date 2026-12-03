// Has this design's print version actually been worked on?
//
// Every design can have a print version (`Design.printVersionOf`), and its
// stitches are kept in step automatically — a PUT on the design re-syncs the
// print version's `pixelData`. The one thing that does NOT follow along is its
// COLOURS, which live in `printColorOverrides` on the print version row.
//
// That makes "is the print version edited" a real question with no visible
// answer: the gallery showed only whether a print version existed, so a design
// whose print colours had never been looked at was indistinguishable from one
// that had been tuned and sent to a printer.
//
// The subtlety is that `printColorOverrides` being populated proves nothing.
// Opening the colours page GENERATES `adjustColorForPrint(hex)` for every
// colour and saves it, so a design nobody has touched still has a full
// override map. The only honest test is whether any stored value differs from
// the value the generator would produce — which is pure arithmetic over the
// overrides themselves, with no pixel data needed.
//
// "Edited since print" is likewise answered by comparing VALUES, never
// timestamps. `PUT /api/designs/[id]` rewrites the print version row on every
// manual save and on the editor's 30-second auto-save, so its `updatedAt`
// moves constantly without a colour changing; a timestamp test would mark a
// printed design stale the moment anyone opened it. What was sent to the
// printer is on the last `source: "print"` revision, so the comparison is that
// snapshot against the colours in use now.

import { adjustColorForPrint } from "./print-compensation";
import { getDmcColorByNumber } from "./dmc-pearl-cotton";

export type PrintStatusKind =
  /** No print version has been created. */
  | "none"
  /** A print version exists, but its colours are the generated defaults. */
  | "default"
  /** At least one colour has been moved off its generated value. */
  | "adjusted"
  /** Exported to the printer, and the colours have not moved since. */
  | "printed"
  /** The colours differ from the ones last sent to the printer. */
  | "edited-since-print";

export interface PrintStatusInput {
  /** Does a print version row exist? */
  hasPrintVersion: boolean;
  /** The PRINT VERSION's `printColorOverrides`, parsed. Null when unset. */
  overrides: Record<string, string> | null;
  /** When the newest `source: "print"` revision was recorded, if any. */
  lastPrintedAt?: string | Date | null;
  /** The overrides stored ON that revision — what the printer actually got. */
  printedOverrides?: Record<string, string> | null;
}

export interface PrintStatus {
  kind: PrintStatusKind;
  /** Short enough for a gallery chip. */
  label: string;
  /** One sentence for a tooltip. */
  detail: string;
  /** How many colours sit away from their generated value. */
  adjustedCount: number;
  /** Does this want someone's attention before the next print run? */
  needsAttention: boolean;
}

function toTime(value: string | Date | null | undefined): number | null {
  if (value == null) return null;
  const t = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

/** Normalise a hex for comparison: `#AABBCC` and `#aabbcc` are one colour. */
function normalizeHex(hex: string): string {
  return hex.trim().toLowerCase();
}

/**
 * Do two override maps describe the same print colours?
 *
 * Key order is irrelevant and case is not a difference, so re-saving the same
 * mix is not an edit. A blank value and a missing key both mean "no override",
 * which keeps a half-written map from reading as a change.
 */
export function sameOverrides(
  a: Record<string, string> | null | undefined,
  b: Record<string, string> | null | undefined,
): boolean {
  const clean = (m: Record<string, string> | null | undefined) => {
    const out = new Map<string, string>();
    for (const [k, v] of Object.entries(m ?? {})) {
      if (typeof v === "string" && v.trim()) out.set(k, normalizeHex(v));
    }
    return out;
  };
  const ma = clean(a);
  const mb = clean(b);
  if (ma.size !== mb.size) return false;
  for (const [k, v] of ma) {
    if (mb.get(k) !== v) return false;
  }
  return true;
}

/**
 * How many overrides differ from what the generator would produce?
 *
 * An entry whose DMC number is not in the palette counts as adjusted: it was
 * put there by hand, since the generator only ever writes palette colours.
 */
export function countAdjustedColors(overrides: Record<string, string> | null): number {
  if (!overrides) return 0;
  let adjusted = 0;
  for (const [dmcNumber, hex] of Object.entries(overrides)) {
    if (typeof hex !== "string" || !hex) continue;
    const color = getDmcColorByNumber(dmcNumber);
    if (!color) {
      adjusted++;
      continue;
    }
    if (normalizeHex(hex) !== normalizeHex(adjustColorForPrint(color.hex))) {
      adjusted++;
    }
  }
  return adjusted;
}

/** Parse a stored overrides JSON string, tolerating junk. */
export function parsePrintOverrides(raw: string | null | undefined): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return null;
  }
}

export function printVersionStatus(input: PrintStatusInput): PrintStatus {
  if (!input.hasPrintVersion) {
    return {
      kind: "none",
      label: "No print version",
      detail: "This design has no print version yet.",
      adjustedCount: 0,
      needsAttention: false,
    };
  }

  const adjustedCount = countAdjustedColors(input.overrides);
  const printedAt = toTime(input.lastPrintedAt);

  if (printedAt !== null) {
    // `printedOverrides` undefined means the caller did not look the snapshot
    // up; only an actual difference counts as an edit, so a caller that cannot
    // supply it gets "printed" rather than a guess.
    if (input.printedOverrides !== undefined &&
        !sameOverrides(input.printedOverrides, input.overrides)) {
      return {
        kind: "edited-since-print",
        label: "Edited since print",
        detail:
          "The print colours have changed since the last print export — the printer has the older ones.",
        adjustedCount,
        needsAttention: true,
      };
    }
    return {
      kind: "printed",
      label: "Printed",
      detail:
        adjustedCount > 0
          ? `Exported for print; ${adjustedCount} colour${adjustedCount === 1 ? "" : "s"} adjusted by hand.`
          : "Exported for print with the generated colours.",
      adjustedCount,
      needsAttention: false,
    };
  }

  if (adjustedCount > 0) {
    return {
      kind: "adjusted",
      label: "Colours adjusted",
      detail: `${adjustedCount} print colour${adjustedCount === 1 ? "" : "s"} moved off the generated value. Never exported for print.`,
      adjustedCount,
      needsAttention: false,
    };
  }

  return {
    kind: "default",
    label: "Print colours untouched",
    detail: "The print version is using the automatically generated colours — nobody has reviewed them.",
    adjustedCount: 0,
    needsAttention: true,
  };
}
