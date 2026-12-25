// Mirror drawing: what is drawn on one side appears on the other.
//
// A reflection is arithmetic on cells, x' = first + last - x, so it is exact on
// any size. On an odd width the middle column is its own reflection; on an even
// one the line runs between the two middle columns and no cell is.
//
// With an area selected, the line runs through the middle of that area and
// copies land only on selected stitches, the way Flip already works inside a
// selection. Drawing outside the selection is not copied.

import { floodFill, getSelectionBounds, type PixelGrid } from "./color-utils";
import type { Cell } from "./round-canvas";

export type MirrorMode = "off" | "left-right" | "top-bottom" | "both";

export interface MirrorFrame {
  mode: Exclude<MirrorMode, "off">;
  /** The mirrored area, in cells, both ends included. */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  selection: boolean[][] | null;
}

// A selection is replaced, never changed, once it is in the store. Its bounds
// take a pass over the whole canvas, too much for every stitch of a stroke.
const boundsOf = new WeakMap<boolean[][], ReturnType<typeof getSelectionBounds>>();

/** Where the mirror lines are, or null when mirroring is off. */
export function mirrorFrame(
  mode: MirrorMode,
  width: number,
  height: number,
  selection: boolean[][] | null,
): MirrorFrame | null {
  if (mode === "off") return null;
  if (selection) {
    let bounds = boundsOf.get(selection);
    if (bounds === undefined) {
      bounds = getSelectionBounds(selection);
      boundsOf.set(selection, bounds);
    }
    if (bounds) return { mode, ...bounds, selection };
  }
  return { mode, minX: 0, maxX: width - 1, minY: 0, maxY: height - 1, selection: null };
}

/** `cells` that are on the canvas, with their reflections. Each cell once. */
export function mirroredCells(cells: readonly Cell[], frame: MirrorFrame | null, width: number, height: number): Cell[] {
  const out: Cell[] = [];
  const seen = new Set<number>();
  const add = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const key = y * width + x;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ x, y });
  };
  const addCopy = (x: number, y: number) => {
    if (!frame!.selection || frame!.selection[y]?.[x]) add(x, y);
  };

  for (const { x, y } of cells) {
    add(x, y);
    if (!frame) continue;
    const across = frame.minX + frame.maxX - x;
    const down = frame.minY + frame.maxY - y;
    if (frame.mode !== "top-bottom") addCopy(across, y);
    if (frame.mode !== "left-right") addCopy(x, down);
    if (frame.mode === "both") addCopy(across, down);
  }
  return out;
}

/** `grid` with `cells` in `color`. Only the rows touched are copied. */
export function paintCells(grid: PixelGrid, cells: readonly Cell[], color: string | null): PixelGrid {
  const next = [...grid];
  const copied = new Set<number>();
  for (const { x, y } of cells) {
    if (!copied.has(y)) {
      next[y] = [...next[y]];
      copied.add(y);
    }
    next[y][x] = color;
  }
  return next;
}

/** The square a brush or eraser covers. */
export function brushCells(x: number, y: number, size: number): Cell[] {
  const radius = Math.floor(size / 2);
  const cells: Cell[] = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) cells.push({ x: x + dx, y: y + dy });
  }
  return cells;
}

/** Every cell of the rectangle between two corners, in either order. */
export function rectangleCells(a: Cell, b: Cell, filled = true): Cell[] {
  const [minX, maxX] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [minY, maxY] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  const cells: Cell[] = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (filled || x === minX || x === maxX || y === minY || y === maxY) cells.push({ x, y });
    }
  }
  return cells;
}

/**
 * Fill from the stitch pressed and from each of its reflections.
 *
 * Each start point floods the area it is in. Copying the filled area across
 * instead would ignore what is on the other side: where the two halves differ
 * by even a stitch it paints over lines there, or leaves gaps along them.
 *
 * A reflection is filled only where it holds the color that was pressed. On a
 * matching design it always does. Where the halves differ, the reflection of
 * a petal can be bare background, and flooding from there would recolor the
 * whole canvas from a press on one petal.
 *
 * An area that reaches across the line holds its own reflections, so it is
 * filled once.
 */
export function mirroredFill(grid: PixelGrid, x: number, y: number, color: string | null, frame: MirrorFrame | null): PixelGrid {
  const pressed = grid[y]?.[x];
  let next = grid;
  for (const cell of mirroredCells([{ x, y }], frame, grid[0]?.length ?? 0, grid.length)) {
    if (next[cell.y][cell.x] === pressed) next = floodFill(next, cell.x, cell.y, color);
  }
  return next;
}
