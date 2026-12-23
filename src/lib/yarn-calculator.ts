import type { ThreadChoice } from "./threads";

// Yarn usage calculator for needlepoint designs
// Uses yards-per-square-inch method: convert stitches to canvas area, then
// multiply by thread consumption rate per square inch.
//
// Thread sizes used:
//   13ct → Size 3 Pearl Cotton (16-yard skeins, thicker thread)
//   14/18ct → Size 5 Pearl Cotton (27-yard skeins)

export type MeshCount = 13 | 14 | 18;
export type ThreadSize = 3 | 5;

export interface YarnCalculationSettings {
  // Yards of thread needed to cover one square inch of canvas
  mesh13ContinentalYardsPerSqIn: number; // Size 3 thread
  mesh13BasketwaveYardsPerSqIn: number;  // Size 3 thread
  mesh14ContinentalYardsPerSqIn: number; // Size 5 thread
  mesh14BasketwaveYardsPerSqIn: number;
  mesh18ContinentalYardsPerSqIn: number;
  mesh18BasketwaveYardsPerSqIn: number;
}

export const DEFAULT_SETTINGS: YarnCalculationSettings = {
  // 13 mesh: 169 stitches/sq in, Size 3 thread (estimated)
  mesh13ContinentalYardsPerSqIn: 2.2,
  mesh13BasketwaveYardsPerSqIn: 2.5,
  // 14 mesh: 196 stitches/sq in, Size 5 thread (field-tested anchor value)
  mesh14ContinentalYardsPerSqIn: 2.1,
  mesh14BasketwaveYardsPerSqIn: 2.4,
  // 18 mesh: 324 stitches/sq in, Size 5 thread.
  // Derived from the 14ct anchor with a hybrid model: per-stitch length =
  // geometric component (front diagonal + back pass, scales with 1/mesh)
  // + constant overhead (canvas thickness passes, thread diameter, tension).
  // Model gives ~2.95 yd/sq in; +5% safety margin → 3.1.
  // (Old value 3.46 assumed per-stitch length doesn't shrink with mesh and
  // overestimated by ~15%; pure linear scaling, 2.7, underestimates.)
  mesh18ContinentalYardsPerSqIn: 3.1,
  mesh18BasketwaveYardsPerSqIn: 3.57, // ~15% more, same ratio as 14ct
};

/**
 * Thread size used for a given canvas mesh count.
 *
 * Size 3 is retired: everything we buy thread for is Size 5. 13ct intro kits
 * were the only Size 3 line and they now arrive finished from the supplier
 * (see lib/sourcing), so we hold no Size 3 stock at all — the inventory table
 * has zero Size 3 rows. Returning 5 here keeps any 13ct lookup pointed at the
 * SKU that actually exists rather than one that never will.
 */
export function threadSizeForMesh(_meshCount: MeshCount): ThreadSize {
  return 5;
}

/** Yards in a standard skein for a given thread size. */
export function skeinYardsForThread(threadSize: ThreadSize): number {
  return threadSize === 3 ? 16 : 27;
}

/** Yards in a standard skein for a given mesh count. */
export function skeinYardsForMesh(meshCount: MeshCount): number {
  return skeinYardsForThread(threadSizeForMesh(meshCount));
}

/** Bobbin yard thresholds for a given mesh count.
 *  Below `min`: finger-wrap from skein (no pre-made bobbin).
 *  Between min and max: pre-made bobbin (sized in whole yards).
 *  Above `max`: full skein.
 */
export function bobbinThresholdsForMesh(meshCount: MeshCount): { min: number; max: number } {
  // Size 3 (13ct) has smaller skeins, so thresholds are proportionally lower
  if (meshCount === 13) return { min: 1.5, max: 4 };
  return { min: 2.4, max: 5 };
}

/** Bobbin yard thresholds for a given thread size (same content as
 *  bobbinThresholdsForMesh; provided for callers that already have threadSize). */
export function bobbinThresholdsForThread(threadSize: ThreadSize): { min: number; max: number } {
  return threadSize === 3 ? { min: 1.5, max: 4 } : { min: 2.4, max: 5 };
}

/** Usable yards per skein when winding bobbins.
 *  Skeins lose some thread to the cut/end during winding; this is the practical
 *  amount we plan ordering against. Scaled proportionally to skein size:
 *    Size 5 → 22 yards effective from a 27-yard skein (~5y waste)
 *    Size 3 → 13 yards effective from a 16-yard skein (~3y waste, same fraction) */
export function effectiveYardsPerSkein(threadSize: ThreadSize): number {
  return threadSize === 3 ? 13 : 22;
}

export type StitchType = "continental" | "basketweave";

export interface YarnUsage {
  dmcNumber: string;
  stitchCount: number;
  squareInches: number;
  yarnYards: number;
  withBuffer: number; // yards with buffer
  skeinsNeeded: number;
  usesFullSkein: boolean; // true if > 4 yards needed, meaning full skein(s) used
}

// Standard DMC Pearl Cotton skein length in yards (Size 5 default; Size 3 = 16)
const SKEIN_YARDS = 27; // DMC Pearl Cotton #5 is approximately 27 yards

// Calculate a smart buffer that scales down for larger amounts.
// Buffer tiers are proportional to skein size (which differs by thread size).
function calculateSmartBuffer(yarnYards: number, bufferPercent: number, skeinYards: number = SKEIN_YARDS): number {
  // Tier 1: small (< skein/3) → full buffer
  // Tier 2: medium (< skein) → 60% of buffer
  // Tier 3: large (>= skein) → 40% of buffer
  const tier1 = skeinYards / 2.7; // ~10 yards for Size 5, ~6 yards for Size 3

  let effectiveBufferPercent: number;
  if (yarnYards < tier1) {
    effectiveBufferPercent = bufferPercent;
  } else if (yarnYards < skeinYards) {
    effectiveBufferPercent = bufferPercent * 0.6;
  } else {
    effectiveBufferPercent = bufferPercent * 0.4;
  }

  // Add buffer with minimum based on required yardage:
  // - Less than 1 yard needed: minimum 0.5 yard buffer
  // - 1+ yards needed: minimum 1 yard buffer
  const minBuffer = yarnYards < 1 ? 0.5 : 1;
  const bufferYards = Math.max(minBuffer, yarnYards * (effectiveBufferPercent / 100));
  return yarnYards + bufferYards;
}

// Get yards per square inch for a given mesh count and stitch type
function getYardsPerSqIn(
  meshCount: MeshCount,
  stitchType: StitchType,
  settings: YarnCalculationSettings
): number {
  const key = `mesh${meshCount}${stitchType === "continental" ? "Continental" : "Basketwave"}YardsPerSqIn` as keyof YarnCalculationSettings;
  return settings[key];
}

export function calculateYarnUsage(
  stitchCounts: Map<string, number>,
  meshCount: MeshCount,
  stitchType: StitchType,
  bufferPercent: number,
  // The shared store passes the design's thread. It is always Size 5 here.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _thread?: ThreadChoice
): YarnUsage[] {
  const yardsPerSqIn = getYardsPerSqIn(meshCount, stitchType, DEFAULT_SETTINGS);
  const skeinYards = skeinYardsForMesh(meshCount);

  // Stitches per square inch = meshCount²
  const stitchesPerSqIn = meshCount * meshCount;

  const results: YarnUsage[] = [];

  // Threshold for using full skeins vs wound portions.
  // Size 3 uses smaller bobbins (smaller skein), so threshold is proportional.
  const bobbinThresholds = bobbinThresholdsForMesh(meshCount);
  const FULL_SKEIN_THRESHOLD = bobbinThresholds.max;

  for (const [dmcNumber, stitchCount] of stitchCounts) {
    const squareInches = stitchCount / stitchesPerSqIn;
    const yarnYards = squareInches * yardsPerSqIn;
    const withBuffer = calculateSmartBuffer(yarnYards, bufferPercent, skeinYards);

    // If more than threshold needed, use full skein(s); otherwise wind the exact amount
    const usesFullSkein = withBuffer > FULL_SKEIN_THRESHOLD;

    // Calculate skeins needed, but be smart about it:
    // Don't add an extra skein just for a small buffer overage
    let skeinsNeeded: number;
    if (!usesFullSkein) {
      skeinsNeeded = 1;
    } else {
      const baseSkeins = Math.floor(yarnYards / skeinYards);
      const remainder = yarnYards - (baseSkeins * skeinYards);

      // If the raw yards fit in N skeins with reasonable headroom (>3 yards),
      // don't bump up to N+1 just because of buffer
      if (baseSkeins > 0 && remainder <= (skeinYards - 3)) {
        // Check if N skeins provide enough margin (at least 10% over raw yards)
        const totalFromBase = baseSkeins * skeinYards;
        if (totalFromBase >= yarnYards * 1.1) {
          skeinsNeeded = baseSkeins;
        } else {
          skeinsNeeded = Math.ceil(withBuffer / skeinYards);
        }
      } else {
        skeinsNeeded = Math.ceil(withBuffer / skeinYards);
      }
    }

    results.push({
      dmcNumber,
      stitchCount,
      squareInches: Math.round(squareInches * 100) / 100,
      yarnYards: Math.round(yarnYards * 100) / 100,
      withBuffer: Math.round(withBuffer * 100) / 100,
      skeinsNeeded,
      usesFullSkein,
    });
  }

  // Sort by stitch count descending
  results.sort((a, b) => b.stitchCount - a.stitchCount);

  return results;
}

export function getTotalYarnYards(usages: YarnUsage[]): number {
  return usages.reduce((sum, u) => sum + u.withBuffer, 0);
}

export function getTotalSkeins(usages: YarnUsage[]): number {
  return usages.reduce((sum, u) => sum + u.skeinsNeeded, 0);
}

// A small leftover above a whole skein (≤ this many yards) is covered by the
// buffer rather than bumping up to another full skein.
const LEFTOVER_THRESHOLD = 5;

// Full skeins one color needs, with the kit's smart bobbin handling: amounts
// within the bobbin range are wound onto a bobbin (0 full skeins), and a small
// leftover above a whole skein is buffer-covered rather than adding a skein.
// This is the count shown per color ("Need N skeins") on the kit pages.
export function fullSkeinsForColor(yardsWithBuffer: number, meshCount: MeshCount): number {
  const skeinYards = skeinYardsForMesh(meshCount);
  const bobbinMax = bobbinThresholdsForMesh(meshCount).max;
  const y = Math.round(yardsWithBuffer * 10) / 10;
  if (y <= bobbinMax) return 0;
  const baseSkeins = Math.floor(y / skeinYards);
  if (baseSkeins === 0) return 1;
  const remainder = y - baseSkeins * skeinYards;
  return remainder <= LEFTOVER_THRESHOLD ? baseSkeins : baseSkeins + 1;
}

/**
 * The full-skein / bobbin split for one colour — the ONLY correct derivation.
 *
 * A colour is either N whole skeins or a single bobbin of leftover yardage,
 * never both. This existed as three separate implementations and one of them
 * (/api/colors/usage) had the leftover test INVERTED and omitted the
 * `baseSkeins === 0` case, so 56% of its rows disagreed with the kit pages —
 * reporting "0 skeins + a 19.7 yd bobbin" for a colour the kit page correctly
 * called 1 skein, despite the bobbin maximum being 5 yd.
 */
export function skeinBreakdownForColor(
  yardsWithBuffer: number,
  meshCount: MeshCount,
): { fullSkeins: number; bobbinYards: number } {
  const y = Math.round(yardsWithBuffer * 10) / 10;
  const fullSkeins = fullSkeinsForColor(y, meshCount);
  return { fullSkeins, bobbinYards: fullSkeins === 0 ? y : 0 };
}

// Total full skeins for a whole kit — matches the kit detail page's
// totals.skeins. Use this for the cached Design.kitSkeinCount so the summary
// header and the detail view always agree.
export function getKitSkeinCount(usages: YarnUsage[], meshCount: MeshCount): number {
  return usages.reduce((sum, u) => sum + fullSkeinsForColor(u.withBuffer, meshCount), 0);
}

export function getTotalStitches(usages: YarnUsage[]): number {
  return usages.reduce((sum, u) => sum + u.stitchCount, 0);
}
