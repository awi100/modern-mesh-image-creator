// Shaped canvases: the outline of the finished piece, to design inside.
//
// The round ornament guide (round-canvas.ts) for other pieces, and the same
// strict rule: a stitch belongs to the piece if ANY part of the outline covers
// it, because the piece is cut or sewn along that line and bare canvas shows
// wherever thread stops short of it.
//
// These are guides to design in, not patterns to cut from. Finishers each have
// their own stocking, so nothing here states a finished size as a standard; the
// size shown is what the outline comes to on this canvas.

import type { PixelGrid } from "./color-utils";
import { checkFootprint, circleFootprint, rimFill, roundDiameter, type Cell } from "./round-canvas";

export type CanvasShapeId =
  | "round"
  | "oval"
  | "heart"
  | "stocking-left"
  | "stocking-right"
  | "mitten-left"
  | "mitten-right"
  | "bell"
  | "coaster"
  | "key-fob"
  | "eyeglass-case"
  | "belt";

export interface CanvasShape {
  id: CanvasShapeId;
  name: string;
  /** A drawing kept in proportion: an SVG path (M, L, C) and which way it faces. */
  path?: string;
  flipped?: boolean;
  /**
   * Or a piece that is as long as its canvas: the least and most its long side
   * may be of its short one, and its outline at that size, drawn upright.
   */
  long?: [min: number, max: number];
  upright?: (width: number, height: number) => Cell[];
}

export interface PlacedShape {
  id: CanvasShapeId;
  /** The outline, in stitches from the canvas's top left. Closed. */
  outline: Cell[];
  /** Its size in stitches. */
  width: number;
  height: number;
}

const CURVE_STEPS = 64;

/** The points of an SVG path of absolute M, L and C commands. */
function flatten(path: string): Cell[] {
  const points: Cell[] = [];
  for (const [, command, numbers] of path.matchAll(/([MLC])([^MLC]*)/g)) {
    const n = numbers.trim().split(/[\s,]+/).map(Number);
    if (command !== "C") {
      points.push({ x: n[0], y: n[1] });
      continue;
    }
    for (let i = 0; i < n.length; i += 6) {
      const from = points[points.length - 1];
      for (let step = 1; step <= CURVE_STEPS; step++) {
        const t = step / CURVE_STEPS;
        const s = 1 - t;
        const at = (a: number, b: number, c: number, d: number) =>
          s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d;
        points.push({ x: at(from.x, n[i], n[i + 2], n[i + 4]), y: at(from.y, n[i + 1], n[i + 3], n[i + 5]) });
      }
    }
  }
  return points;
}

/** A rectangle with its corners rounded, by one radius at the top and one at the bottom. */
function rounded(width: number, height: number, top: number, bottom: number): Cell[] {
  const points: Cell[] = [];
  const corner = (cx: number, cy: number, r: number, from: number) => {
    const steps = r ? CURVE_STEPS : 0;
    for (let i = 0; i <= steps; i++) {
      const a = ((from + (steps ? (90 * i) / steps : 0)) * Math.PI) / 180;
      points.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
  };
  corner(top, top, top, 180);
  corner(width - top, top, top, 270);
  corner(width - bottom, height - bottom, bottom, 0);
  corner(bottom, height - bottom, bottom, 90);
  return points;
}

function ellipse(width: number, height: number): Cell[] {
  const points = CURVE_STEPS * 8;
  return Array.from({ length: points }, (_, i) => {
    const a = (i * 2 * Math.PI) / points;
    return { x: (width / 2) * (1 + Math.cos(a)), y: (height / 2) * (1 + Math.sin(a)) };
  });
}

// Toe to the left; the other one is this turned over.
const STOCKING =
  "M44 0 L100 0 C100 34 98 62 99 88 C100 118 90 138 66 140 C52 141 40 141 26 141 " +
  "C8 141 0 131 0 118 C0 104 10 97 22 93 C37 88 45 78 45 60 C45 40 44 20 44 0";
// Thumb to the left.
const MITTEN =
  "M34 130 L34 100 C24 95 11 86 4 74 C-2 63 5 53 14 56 C22 59 27 66 34 70 " +
  "C33 60 32 50 32 40 C32 14 44 0 66 0 C88 0 100 14 100 40 C100 62 96 80 95 100 L95 130 L34 130";
const HEART =
  "M50 92 C40 82 0 60 0 27 C0 10 12 0 26 0 C38 0 46 7 50 17 " +
  "C54 7 62 0 74 0 C88 0 100 10 100 27 C100 60 60 82 50 92";
const BELL =
  "M50 0 C72 0 82 16 83 38 C84 62 88 76 100 86 L100 95 L62 95 C62 104 57 109 50 109 " +
  "C43 109 38 104 38 95 L0 95 L0 86 C12 76 16 62 17 38 C18 16 28 0 50 0";

export const CANVAS_SHAPES: readonly CanvasShape[] = [
  { id: "round", name: "Round", long: [1, 1], upright: ellipse },
  { id: "oval", name: "Oval", long: [1.25, 2], upright: ellipse },
  { id: "heart", name: "Heart", path: HEART },
  { id: "stocking-left", name: "Stocking, toe left", path: STOCKING },
  { id: "stocking-right", name: "Stocking, toe right", path: STOCKING, flipped: true },
  { id: "mitten-left", name: "Mitten, thumb left", path: MITTEN },
  { id: "mitten-right", name: "Mitten, thumb right", path: MITTEN, flipped: true },
  { id: "bell", name: "Bell", path: BELL },
  { id: "coaster", name: "Coaster", long: [1, 1], upright: (w, h) => rounded(w, h, w * 0.12, w * 0.12) },
  { id: "key-fob", name: "Key fob", long: [2.5, 5], upright: (w, h) => rounded(w, h, 0, w / 2) },
  { id: "eyeglass-case", name: "Eyeglass case", long: [1.8, 2.4], upright: (w, h) => rounded(w, h, 0, w * 0.3) },
  { id: "belt", name: "Belt", long: [8, Infinity], upright: (w, h) => rounded(w, h, w * 0.25, w * 0.25) },
];

export function getCanvasShape(id: unknown): CanvasShape | null {
  return CANVAS_SHAPES.find((s) => s.id === id) ?? null;
}

/**
 * A whole number of stitches, odd or even as the canvas is, so that centered
 * its straight sides run between stitches. A side through the middle of a row
 * would add that whole row to the piece.
 */
function wholeStitches(size: number, canvas: number): number {
  const whole = Math.min(canvas, Math.floor(size + 1e-9));
  return Math.max(1, (canvas - whole) % 2 ? whole - 1 : whole);
}

/** The largest of this shape the canvas holds, centered. */
export function placeShape(id: CanvasShapeId, gridWidth: number, gridHeight: number): PlacedShape {
  const shape = getCanvasShape(id)!;
  let width: number;
  let height: number;
  let points: Cell[];

  if (id === "round") {
    // Exactly the round guide's circle (round-canvas.ts).
    width = height = roundDiameter(gridWidth, gridHeight);
    points = ellipse(width, height);
  } else if (shape.long && shape.upright) {
    const [least, most] = shape.long;
    const canvasLong = Math.max(gridWidth, gridHeight);
    const canvasShort = Math.min(gridWidth, gridHeight);
    const ratio = Math.min(most, Math.max(least, canvasLong / canvasShort));
    const across = Math.min(canvasShort, canvasLong / ratio);
    const lying = gridWidth > gridHeight;
    width = wholeStitches(lying ? across * ratio : across, gridWidth);
    height = wholeStitches(lying ? across : across * ratio, gridHeight);
    points = lying
      ? shape.upright(height, width).map(({ x, y }) => ({ x: y, y: x }))
      : shape.upright(width, height);
  } else {
    const drawn = flatten(shape.path!);
    const xs = drawn.map((p) => p.x);
    const ys = drawn.map((p) => p.y);
    const [left, top] = [Math.min(...xs), Math.min(...ys)];
    const [w, h] = [Math.max(...xs) - left, Math.max(...ys) - top];
    const scale = Math.min(gridWidth / w, gridHeight / h);
    width = wholeStitches(w * scale, gridWidth);
    height = wholeStitches(h * scale, gridHeight);
    points = drawn.map(({ x, y }) => {
      const across = (x - left) / w;
      return { x: (shape.flipped ? 1 - across : across) * width, y: ((y - top) / h) * height };
    });
  }

  const dx = (gridWidth - width) / 2;
  const dy = (gridHeight - height) / 2;
  return { id, width, height, outline: points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
}

/** Ignores an outline that only touches a stitch along its side. */
const EPS = 1e-6;

/**
 * Every stitch any part of the outline covers. Either the outline runs through
 * the stitch, or it does not and the stitch is wholly in or wholly out, which
 * its middle settles.
 */
export function outlineFootprint(outline: readonly Cell[], width: number, height: number): boolean[][] {
  const out: boolean[][] = Array.from({ length: height }, () => Array(width).fill(false));
  const crossings: number[][] = Array.from({ length: height }, () => []);

  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const [low, high] = a.y <= b.y ? [a, b] : [b, a];
    const xAt = (y: number) => (high.y === low.y ? low.x : low.x + ((high.x - low.x) * (y - low.y)) / (high.y - low.y));
    for (let row = Math.max(0, Math.floor(low.y)); row <= Math.min(height - 1, Math.floor(high.y)); row++) {
      const middle = row + 0.5;
      if (low.y <= middle && middle < high.y) crossings[row].push(xAt(middle));

      // The part of this edge inside the row, and the stitches it runs through.
      const from = Math.max(low.y, row + EPS);
      const to = Math.min(high.y, row + 1 - EPS);
      if (from > to) continue;
      const ends = low.y === high.y ? [a.x, b.x] : [xAt(from), xAt(to)];
      const first = Math.floor(Math.min(...ends) + EPS);
      const last = Math.floor(Math.max(...ends) - EPS);
      for (let x = Math.max(0, first); x <= Math.min(width - 1, last); x++) out[row][x] = true;
    }
  });

  crossings.forEach((xs, row) => {
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let x = Math.max(0, Math.ceil(xs[i] - 0.5)); x < width && x + 0.5 < xs[i + 1]; x++) out[row][x] = true;
    }
  });
  return out;
}

/** What a shape covers on one canvas. Work it out once and keep it: drawing needs it at every stitch. */
export interface ShapeArea extends PlacedShape {
  footprint: boolean[][];
  footprintCount: number;
  /** How far in each stitch is, in thirds of a stitch: 3 along the edge, 0 outside. */
  depth: number[][];
  outside: { x: number; y: number; width: number }[];
}

export function shapeArea(id: CanvasShapeId, gridWidth: number, gridHeight: number): ShapeArea {
  const placed = placeShape(id, gridWidth, gridHeight);
  const footprint =
    id === "round"
      ? circleFootprint(gridWidth, gridHeight, placed.width)
      : outlineFootprint(placed.outline, gridWidth, gridHeight);
  return {
    ...placed,
    footprint,
    footprintCount: footprint.reduce((n, row) => n + row.filter(Boolean).length, 0),
    depth: depthInside(footprint),
    outside: outsideRuns(footprint),
  };
}

/** Distance from the outside: 3 for a step across or down, 4 for a diagonal one. */
function depthInside(footprint: boolean[][]): number[][] {
  const height = footprint.length;
  const width = footprint[0]?.length ?? 0;
  const depth = footprint.map((row) => row.map((inside) => (inside ? Infinity : 0)));
  const at = (x: number, y: number) => depth[y]?.[x] ?? 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      depth[y][x] = Math.min(depth[y][x], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      depth[y][x] = Math.min(depth[y][x], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
    }
  }
  return depth;
}

/** The stitches outside a piece, as runs along each row: far fewer to dim than cells. */
function outsideRuns(footprint: boolean[][]): ShapeArea["outside"] {
  const runs: ShapeArea["outside"] = [];
  footprint.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x]) continue;
      const from = x;
      while (x + 1 < row.length && !row[x + 1]) x++;
      runs.push({ x: from, y, width: x + 1 - from });
    }
  });
  return runs;
}

export interface ShapeCheck {
  /** Bare stitches where the stitching stops just short of the edge. Safe to fill. */
  edgeGaps: Cell[];
  /** Bare squares closed in by stitches: they can be a choice, so never filled. */
  holes: Cell[];
  /** Bare stitches that are simply not drawn yet. */
  unstitched: number;
}

/** Stitching that stops further than this from the edge is unfinished, not short of it. */
const EDGE_STITCHES = 4;
/** A bare patch larger than this, closed in by stitches, is a part not drawn yet. */
const LARGEST_HOLE = 24;

/** The cells beside a cell, corners included. */
function around({ x, y }: Cell): Cell[] {
  const cells: Cell[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) cells.push({ x: x + dx, y: y + dy });
  return cells;
}

/**
 * Where the stitching falls short of the edge.
 *
 * The round guide calls every open bare stitch the rim, which suits an
 * ornament that is nearly done. A shape is chosen before anything is drawn, and
 * by that rule filling the edge around one small motif would flood the whole
 * stocking. So a gap here lies near the edge, between it and stitching further
 * in: it is found by stepping outward from stitches, never along the edge,
 * so filling the gaps does not make new ones beside them.
 *
 * A border drawn first closes in a whole bare canvas, so only a small patch
 * counts as a hole. Whatever else is bare is counted as not drawn yet.
 */
export function checkShape(grid: PixelGrid, area: ShapeArea): ShapeCheck {
  const { rimGaps: open, holes: closed } = checkFootprint(grid, area.footprint, true);
  const width = area.footprint[0]?.length ?? 0;
  const keyOf = ({ x, y }: Cell) => y * width + x;
  const depthAt = ({ x, y }: Cell) => area.depth[y]?.[x] ?? 0;

  const edgeGaps: Cell[] = [];
  const found = new Set<number>();
  const covered = (c: Cell) => grid[c.y]?.[c.x] != null || found.has(keyOf(c));
  let waiting = open.filter((c) => depthAt(c) <= EDGE_STITCHES * 3);
  for (let step = 0; step < EDGE_STITCHES && waiting.length; step++) {
    const now: Cell[] = [];
    const later: Cell[] = [];
    for (const cell of waiting) {
      const inside = around(cell).filter((c) => depthAt(c) > 0);
      const inward = inside.filter((c) => depthAt(c) > depthAt(cell));
      const straight = inward.filter((c) => c.x === cell.x || c.y === cell.y);
      // Straight in from this one; at a corner, diagonally; and at a point
      // such as the tip of a heart, where nothing is further in, any of them.
      const from = straight.length ? straight : inward.length ? inward : inside;
      (from.some(covered) ? now : later).push(cell);
    }
    if (!now.length) break;
    for (const cell of now) found.add(keyOf(cell));
    edgeGaps.push(...now);
    waiting = later;
  }

  const holes: Cell[] = [];
  const left = new Map(closed.map((c) => [keyOf(c), c]));
  for (const start of closed) {
    if (!left.delete(keyOf(start))) continue;
    const patch = [start];
    for (let i = 0; i < patch.length; i++) {
      for (const c of around(patch[i])) if (c.x >= 0 && c.x < width && left.delete(keyOf(c))) patch.push(c);
    }
    if (patch.length <= LARGEST_HOLE) holes.push(...patch);
  }
  return { edgeGaps, holes, unstitched: open.length + closed.length - edgeGaps.length - holes.length };
}

/** The edge gaps, each in the color just inside it; null everywhere else. */
export function edgeFill(grid: PixelGrid, area: ShapeArea, gaps: readonly Cell[]): PixelGrid {
  return rimFill(grid, gaps, area.id === "round" ? undefined : (x, y) => -area.depth[y][x]);
}
