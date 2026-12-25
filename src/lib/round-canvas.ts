// Round canvases: does the stitching reach a true circle all the way round?
//
// The self-finishing ornaments take a 4in round. The finished piece is cut to
// a 4in circle, so every point within 2in of the centre has to be stitched or
// bare canvas shows at the rim. In December 2026 the Gingerbread Ornament was
// found short in places, and it was not the only one: all four live 4in
// ornaments stopped up to ~1.5 stitches (2mm) inside the circle somewhere.
//
// The cause is how a circle becomes stitches. The Circle shape keeps a cell
// when at least HALF of it is inside the circle (`renderShape`), which is the
// right rule for a circle that sits inside a design and the wrong one for a
// circle that IS the edge of the piece: every rim cell that is less than half
// inside is left bare, and the true circle runs through them. A hand-drawn rim
// does the same thing less evenly.
//
// So the rule here is stricter: a cell is inside the round if ANY part of the
// circle covers it. Stitching every such cell puts thread under every point of
// the 4in circle, at the cost of at most one stitch past it, which the
// finishing hides.

import type { PixelGrid } from "./color-utils";

export interface Cell {
  x: number;
  y: number;
}

export interface RoundCheck {
  /** Diameter of the circle, in stitches. */
  diameter: number;
  /** Cells the circle covers (any part of the cell). */
  footprintCount: number;
  /**
   * Blank cells under the circle that are open to the outside: the rim falls
   * short here. Safe to fill with the neighbouring colour.
   */
  rimGaps: Cell[];
  /**
   * Blank cells under the circle that stitches enclose: holes in the design
   * itself. Reported, never filled, because a hole can be a choice.
   */
  holes: Cell[];
}

/** Just under the radius, so a cell that only touches the circle at one point is not counted. */
const EPS = 1e-9;

/**
 * The biggest circle the canvas holds, in stitches: a 4in x 4in canvas at
 * 18 mesh gives 72, the 4in round.
 */
export function roundDiameter(gridWidth: number, gridHeight: number): number {
  return Math.min(gridWidth, gridHeight);
}

/**
 * Cells any part of a circle of `diameter` stitches covers, the circle centred
 * on the canvas. A cell is covered when its closest point to the centre lies
 * strictly inside the circle.
 */
export function circleFootprint(width: number, height: number, diameter: number): boolean[][] {
  const cx = width / 2;
  const cy = height / 2;
  const r = diameter / 2;
  const out: boolean[][] = [];
  for (let y = 0; y < height; y++) {
    const row: boolean[] = [];
    const ny = Math.max(y, Math.min(cy, y + 1));
    for (let x = 0; x < width; x++) {
      const nx = Math.max(x, Math.min(cx, x + 1));
      row.push(Math.hypot(nx - cx, ny - cy) < r - EPS);
    }
    out.push(row);
  }
  return out;
}

const NEIGHBOURS_8: readonly (readonly [number, number])[] = [
  [0, -1], [-1, 0], [1, 0], [0, 1],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
];

/**
 * Which blank cells under the circle are rim (open to the outside) and which
 * are holes (closed in by stitches).
 *
 * "Open to the outside" is reached through blank cells, diagonals included.
 * The diagonal matters: on a stepped rim a bare cell can sit in the inside
 * corner of a step, touching the outside only at a corner, and it is still
 * the rim falling short, not a hole in the picture.
 */
export function checkRound(grid: PixelGrid, diameter: number): RoundCheck {
  const height = grid.length;
  const width = height ? grid[0].length : 0;
  return { diameter, ...checkFootprint(grid, circleFootprint(width, height, diameter)) };
}

/**
 * The same check for any piece, given the cells it covers. `outsideOpen` counts
 * everything past the edge as outside, stitched or not: background is often
 * drawn a little over the outline of a stocking, and a bare stitch just inside
 * it is still the edge falling short, not a hole.
 */
export function checkFootprint(
  grid: PixelGrid,
  footprint: readonly (readonly boolean[])[],
  outsideOpen = false,
): Omit<RoundCheck, "diameter"> {
  const height = grid.length;
  const width = height ? grid[0].length : 0;
  const blank = (x: number, y: number) => grid[y]?.[x] == null;

  // Flood the blank cells from the outside: every blank cell outside the
  // circle, and every blank cell on the canvas border (the world beyond the
  // canvas is bare too).
  const open: boolean[][] = Array.from({ length: height }, () => Array(width).fill(false));
  const queue: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const border = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      if (footprint[y][x] ? border && blank(x, y) : outsideOpen || blank(x, y)) {
        open[y][x] = true;
        queue.push(y * width + x);
      }
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const x = queue[i] % width;
    const y = (queue[i] - x) / width;
    for (const [dx, dy] of NEIGHBOURS_8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (open[ny][nx] || !blank(nx, ny)) continue;
      open[ny][nx] = true;
      queue.push(ny * width + nx);
    }
  }

  const rimGaps: Cell[] = [];
  const holes: Cell[] = [];
  let footprintCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!footprint[y][x]) continue;
      footprintCount++;
      if (!blank(x, y)) continue;
      (open[y][x] ? rimGaps : holes).push({ x, y });
    }
  }
  return { footprintCount, rimGaps, holes };
}

/**
 * A layer that fills the given gaps and nothing else: null everywhere except
 * the gap cells, each given the colour of the stitch just inside it.
 *
 * "Just inside" is the side neighbour nearest the centre, so the picture is
 * carried straight outward: a background ring carries on as the background,
 * and a line or a boundary between two colours that runs into the rim carries
 * on to the edge. Only when no side neighbour is stitched does a corner one
 * count. Filled one ring at a time from the stitching outward, so a gap two
 * cells deep takes its colour from the cell filled before it.
 *
 * Deterministic: each ring is decided from the ring before it, never from
 * cells filled earlier in the same pass, and a tie between two neighbours
 * equally near the centre goes to the lower DMC number.
 *
 * `outward` says how far out a cell is, for a piece whose inside is not
 * toward the centre of the canvas, like the foot of a stocking.
 */
export function rimFill(
  grid: PixelGrid,
  gaps: readonly Cell[],
  outward?: (x: number, y: number) => number,
): PixelGrid {
  const height = grid.length;
  const width = height ? grid[0].length : 0;
  const cx = width / 2;
  const cy = height / 2;
  const known: PixelGrid = grid.map((row) => row.slice());
  const out: PixelGrid = Array.from({ length: height }, () => Array(width).fill(null));

  const inward = (cell: Cell, offsets: readonly (readonly [number, number])[]): string | null => {
    let best: string | null = null;
    let bestDist = Infinity;
    for (const [dx, dy] of offsets) {
      const colour = known[cell.y + dy]?.[cell.x + dx];
      if (colour == null) continue;
      const dist = outward
        ? outward(cell.x + dx, cell.y + dy)
        : Math.hypot(cell.x + dx + 0.5 - cx, cell.y + dy + 0.5 - cy);
      if (dist < bestDist - 1e-9 || (Math.abs(dist - bestDist) <= 1e-9 && best !== null && colour < best)) {
        best = colour;
        bestDist = dist;
      }
    }
    return best;
  };

  let pending = gaps.filter((g) => known[g.y]?.[g.x] == null);
  while (pending.length) {
    const decided: { cell: Cell; colour: string }[] = [];
    const still: Cell[] = [];
    for (const cell of pending) {
      const colour = inward(cell, NEIGHBOURS_8.slice(0, 4)) ?? inward(cell, NEIGHBOURS_8.slice(4));
      if (colour === null) still.push(cell);
      else decided.push({ cell, colour });
    }
    if (!decided.length) break; // nothing stitched anywhere near: leave them
    for (const { cell, colour } of decided) {
      known[cell.y][cell.x] = colour;
      out[cell.y][cell.x] = colour;
    }
    pending = still;
  }
  return out;
}

/**
 * Does this design look like a round piece, so the editor should show the
 * circle without being asked?
 *
 * A near-square canvas, all four corners bare, nine tenths of the circle
 * stitched and most of the canvas outside it bare. All four live 4in
 * ornaments pass; a square design, a blank canvas and a design that merely
 * has a circle in it do not.
 */
export function looksRound(grid: PixelGrid): boolean {
  const height = grid.length;
  const width = height ? grid[0].length : 0;
  if (width < 8 || height < 8) return false;
  if (Math.min(width, height) / Math.max(width, height) < 0.9) return false;
  const corners = [grid[0][0], grid[0][width - 1], grid[height - 1][0], grid[height - 1][width - 1]];
  if (corners.some((c) => c != null)) return false;

  const footprint = circleFootprint(width, height, roundDiameter(width, height));
  let inside = 0;
  let insideStitched = 0;
  let outside = 0;
  let outsideBlank = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const stitched = grid[y][x] != null;
      if (footprint[y][x]) {
        inside++;
        if (stitched) insideStitched++;
      } else {
        outside++;
        if (!stitched) outsideBlank++;
      }
    }
  }
  return insideStitched >= 0.9 * inside && outsideBlank >= 0.5 * outside;
}

/**
 * Which layer a rim fill goes on: the bottom visible, unlocked layer, which is
 * where the background lives. On a layer of its own the rim would stay its
 * old colour when the background was recoloured, and would sit on top of
 * anything later painted under it. -1 when every visible layer is locked.
 *
 * Any visible layer can take it: a rim gap is bare in the visible composite,
 * so every visible layer is empty there and the fill shows exactly as
 * computed.
 */
export function rimFillTarget(layers: readonly { visible: boolean; locked?: boolean }[]): number {
  return layers.findIndex((l) => l.visible && !l.locked);
}
