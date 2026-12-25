import { isUnbuyableInPearl5 } from "./dmc-availability";
import { DMC_PEARL_COTTON, findNearestFromSubset, type DmcColor } from "./dmc-pearl-cotton";

/**
 * The thread a design is stitched in, as the shared store.ts expects it.
 *
 * The public app lets this be chosen (its own, longer, threads.ts). Here every
 * design is Size 5 Pearl Cotton and the calculator takes no notice of it.
 */
export const THREAD_TYPES = ["pearl-5"] as const;
export type ThreadType = (typeof THREAD_TYPES)[number];
export const DEFAULT_THREAD: ThreadType = "pearl-5";

export interface ThreadChoice {
  threadType: ThreadType;
  threadStrands: number | null;
}

export const DEFAULT_THREAD_CHOICE: ThreadChoice = { threadType: "pearl-5", threadStrands: null };

export function isSoldIn(_threadType: ThreadType, dmcNumber: string): boolean {
  return !isUnbuyableInPearl5(dmcNumber);
}

/** The colours that cannot be bought in this thread, each with its nearest that can. */
export function unsoldColors(threadType: ThreadType, used: readonly DmcColor[]): { color: DmcColor; closest: DmcColor }[] {
  // Each gets one of its own, or two shades would merge.
  const taken = new Set(used.map((c) => c.dmcNumber));
  return used
    .filter((c) => !isSoldIn(threadType, c.dmcNumber))
    .map((color) => {
      const free = DMC_PEARL_COTTON.filter((c) => isSoldIn(threadType, c.dmcNumber) && !taken.has(c.dmcNumber));
      const closest = findNearestFromSubset(color.rgb.r, color.rgb.g, color.rgb.b, free);
      taken.add(closest.dmcNumber);
      return { color, closest };
    });
}
