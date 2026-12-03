// Placing one pixel grid inside another.
//
// Importing a photo, or another design, used to go through `initializeGrid`,
// which REPLACES the layer stack with a single new layer and throws the undo
// history away. So the only way to combine two things was to import one, then
// redraw the other by hand. This module is the arithmetic for putting a source
// grid onto a destination canvas without touching anything already there; the
// store's `addLayerWithGrid` puts the result on a new layer.
//
// Pure and side-effect free, so it can be tested without a DOM.

export type PixelGrid = (string | null)[][];

/**
 * How a source grid that does not match the canvas is placed.
 *
 * - `fit`    — shrink it (never enlarge) until the whole thing fits, centred.
 * - `center` — leave it at its own scale, centred, cropping whatever overflows.
 *
 * Both centre, because a design dropped onto a canvas belongs in the middle;
 * they differ only when the source is bigger than the destination, which is
 * exactly the case worth offering a choice about. Nothing ever ENLARGES: a
 * 40-stitch design blown up to 112 by nearest neighbour is the blocky-upscale
 * failure that made the built-in shapes look wrong, and there is no more
 * detail in the source to recover.
 */
export type PlaceMode = "fit" | "center";

/** Width and height of a grid, tolerating ragged or empty input. */
export function gridSize(grid: PixelGrid): { width: number; height: number } {
  const height = grid.length;
  let width = 0;
  for (const row of grid) {
    if (row && row.length > width) width = row.length;
  }
  return { width: height === 0 ? 0 : width, height };
}

/** Does this grid contain any stitch at all? */
export function isGridEmpty(grid: PixelGrid): boolean {
  for (const row of grid) {
    if (!row) continue;
    for (const cell of row) {
      if (cell) return false;
    }
  }
  return true;
}

/** An empty destination-sized grid. */
function emptyGrid(width: number, height: number): PixelGrid {
  return Array.from({ length: height }, () => Array<string | null>(width).fill(null));
}

/**
 * Place `src` onto a `destWidth` x `destHeight` canvas, centred.
 *
 * Always returns a grid of exactly the destination size with every row the
 * same length — a ragged layer is a crash waiting to happen in every consumer
 * that indexes `grid[y][x]`.
 */
export function placeGrid(
  src: PixelGrid,
  destWidth: number,
  destHeight: number,
  mode: PlaceMode = "fit",
): PixelGrid {
  const dw = Math.max(0, Math.floor(destWidth));
  const dh = Math.max(0, Math.floor(destHeight));
  const out = emptyGrid(dw, dh);
  if (dw === 0 || dh === 0) return out;

  const { width: sw, height: sh } = gridSize(src);
  if (sw === 0 || sh === 0) return out;

  // Never enlarge; `center` never scales at all.
  const scale = mode === "fit" ? Math.min(1, dw / sw, dh / sh) : 1;
  const scaledW = Math.max(1, Math.round(sw * scale));
  const scaledH = Math.max(1, Math.round(sh * scale));

  // In `center` mode an oversized source is cropped symmetrically: the offset
  // goes negative and the far edge falls off too, so the MIDDLE survives
  // rather than the top-left corner.
  const offsetX = Math.floor((dw - scaledW) / 2);
  const offsetY = Math.floor((dh - scaledH) / 2);

  // Walked destination-first, so the crop and the scale stay in one place.
  for (let dy = 0; dy < dh; dy++) {
    const sy = dy - offsetY; // position within the scaled source
    if (sy < 0 || sy >= scaledH) continue;
    const srcRow = src[Math.min(sh - 1, Math.floor((sy / scaledH) * sh))];
    if (!srcRow) continue;
    for (let dx = 0; dx < dw; dx++) {
      const sx = dx - offsetX;
      if (sx < 0 || sx >= scaledW) continue;
      const cell = srcRow[Math.min(sw - 1, Math.floor((sx / scaledW) * sw))];
      if (cell) out[dy][dx] = cell;
    }
  }

  return out;
}

/**
 * A layer name that is not already taken.
 *
 * Imported layers are named after what they came from, and two imports of the
 * same design would otherwise be indistinguishable in the panel.
 */
export function nextLayerName(existing: readonly string[], base: string): string {
  const trimmed = base.trim() || "Layer";
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  if (!taken.has(trimmed.toLowerCase())) return trimmed;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${trimmed} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return trimmed;
}
