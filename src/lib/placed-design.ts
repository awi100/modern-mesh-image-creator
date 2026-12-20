// Placing another saved design on this canvas as its own layer.
//
// A design could already be added as a layer, from the Layers panel's menu,
// but it was dropped straight in: centred, either shrunk to fit or cropped,
// with no way to move it or choose its size. A photo, meanwhile, could be
// dragged and resized before it became a layer. A design now goes through that
// same placement: it floats over the canvas, drags to move, − / + resize it,
// and Done adds it as a layer named after the design.
//
// Three choices, each made for a reason:
//
// - **It is trimmed to its stitches first.** A design's grid includes the
//   blank canvas around the motif, so a 112 x 112 design arriving on a
//   112 x 112 canvas would fill it exactly and could not be moved at all.
//   Only the stitched area is placed.
// - **It never grows past its own size.** Enlarging stitches cannot add
//   detail; a 30-stitch motif blown up to 90 is every stitch turned into a
//   3 x 3 block (the blocky-upscale failure that made the old shapes look
//   wrong). It starts at its own size, or shrunk to fit if that is too big
//   for this canvas, and − makes it smaller from there.
// - **Every size is drawn from the saved stitches**, never from the size
//   before, so pressing − then + puts back exactly what was there.
//
// Pure and DOM-free, so it can be tested without a browser.

import { fitImageSize, type Size } from "./image-layer";
import { gridSize, type PixelGrid } from "./layer-import";

/** What the import dialog hands the editor for placing a saved design. */
export interface DesignLayerSource {
  /** The design's name, which the new layer is named after. */
  name: string;
  /** Its stitches, trimmed to the stitched area (see `trimToStitches`). */
  grid: PixelGrid;
  /** Where that trimmed area sat in the design it came from. */
  offset: { x: number; y: number };
  /** The size of the design it came from. */
  sourceSize: Size;
}

/**
 * Cut a grid down to the rectangle that holds its stitches.
 *
 * Returns null for a grid with no stitches at all: there is nothing to place.
 * The result is rectangular even when the input rows are ragged.
 */
export function trimToStitches(grid: PixelGrid): { grid: PixelGrid; offset: { x: number; y: number } } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y];
    if (!row) continue;
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;

  const out: PixelGrid = [];
  for (let y = minY; y <= maxY; y++) {
    const row = grid[y] ?? [];
    const line: (string | null)[] = [];
    for (let x = minX; x <= maxX; x++) line.push(row[x] || null);
    out.push(line);
  }
  return { grid: out, offset: { x: minX, y: minY } };
}

/**
 * Build the placing source for a saved design, or null if it has no stitches.
 */
export function designLayerSource(name: string, grid: PixelGrid): DesignLayerSource | null {
  const trimmed = trimToStitches(grid);
  if (!trimmed) return null;
  return {
    name: name.trim() || "Imported design",
    grid: trimmed.grid,
    offset: trimmed.offset,
    sourceSize: gridSize(grid),
  };
}

/**
 * The size a design starts at, which is also the largest it can be made: its
 * own size if that fits the canvas, otherwise the largest size with its
 * proportions that does.
 */
export function designStartSize(source: DesignLayerSource, canvasWidth: number, canvasHeight: number): Size {
  const own = gridSize(source.grid);
  if (own.width === 0 || own.height === 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return { width: 0, height: 0 };
  }
  if (own.width <= canvasWidth && own.height <= canvasHeight) return own;
  return fitImageSize(own.width, own.height, canvasWidth, canvasHeight);
}

/**
 * Where a design starts. On a canvas the same size as the one it came from it
 * goes exactly where it was there, so two designs drawn on the same canvas
 * line up as they were drawn. Anywhere else it is centred.
 */
export function designStartPosition(
  source: DesignLayerSource,
  size: Size,
  canvasWidth: number,
  canvasHeight: number,
): { x: number; y: number } {
  const own = gridSize(source.grid);
  const sameCanvas = source.sourceSize.width === canvasWidth && source.sourceSize.height === canvasHeight;
  if (sameCanvas && size.width === own.width && size.height === own.height) {
    return { ...source.offset };
  }
  return {
    x: Math.max(0, Math.floor((canvasWidth - size.width) / 2)),
    y: Math.max(0, Math.floor((canvasHeight - size.height) / 2)),
  };
}

/**
 * The design's stitches at exactly `width` x `height`.
 *
 * Each new stitch takes the saved stitch under its centre (nearest
 * neighbour). At the design's own size that is a stitch-for-stitch copy. When
 * shrinking, some rows and columns are necessarily left out, so a one-stitch
 * outline can break; the result is on screen before Done, so it is seen
 * before it is kept.
 */
export function renderGridAtSize(grid: PixelGrid, width: number, height: number): PixelGrid {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const out: PixelGrid = Array.from({ length: h }, () => Array<string | null>(w).fill(null));
  const { width: sw, height: sh } = gridSize(grid);
  if (w === 0 || h === 0 || sw === 0 || sh === 0) return out;

  for (let y = 0; y < h; y++) {
    const row = grid[Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / h))];
    if (!row) continue;
    for (let x = 0; x < w; x++) {
      const cell = row[Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / w))];
      if (cell) out[y][x] = cell;
    }
  }
  return out;
}
