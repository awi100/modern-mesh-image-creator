/** A size as people read it: 3.33, not 3.3333333333333335. Whole and half inches stay as they are. */
export function inches(size: number): number {
  return Number(size.toFixed(2));
}
