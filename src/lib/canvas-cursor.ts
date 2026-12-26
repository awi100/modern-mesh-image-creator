import type { Layer } from "./store";
import { getDmcColorByNumber } from "./dmc-pearl-cotton";

/**
 * The square the keyboard is on.
 *
 * Every tool used to need a pointer: the arrow keys only slid the canvas about,
 * so nobody without a mouse or a touch screen could place a stitch.
 */
export interface Square {
  x: number;
  y: number;
}

const STEPS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  PageUp: [0, -10],
  PageDown: [0, 10],
};

/** Which way a key moves, or null if it doesn't move. */
export function stepFor(key: string): readonly [number, number] | null {
  return STEPS[key] ?? null;
}

/** The square after a key, kept on the canvas. Home and End go along the row. */
export function moveSquare(at: Square, key: string, width: number, height: number): Square | null {
  if (key === "Home") return { x: 0, y: at.y };
  if (key === "End") return { x: width - 1, y: at.y };
  const step = stepFor(key);
  if (!step) return null;
  return {
    x: Math.max(0, Math.min(width - 1, at.x + step[0])),
    y: Math.max(0, Math.min(height - 1, at.y + step[1])),
  };
}

/** The part of the canvas pane nothing floats over, measured from its middle. */
export interface ClearArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** How far to slide the canvas along one axis so the square is in the clear. */
function slide(from: number, to: number, low: number, high: number): number {
  if (from < low) return low - from;
  if (to > high) return high - to;
  return 0;
}

/** The pan that brings a square into view, or the same pan if it already is. */
export function panToShow(
  at: Square,
  pan: Square,
  grid: { width: number; height: number },
  cellSize: number,
  clear: ClearArea,
): Square {
  // The canvas is centered in its pane, then moved by the pan.
  const left = pan.x + (at.x - grid.width / 2) * cellSize;
  const top = pan.y + (at.y - grid.height / 2) * cellSize;
  return {
    x: pan.x + slide(left, left + cellSize, clear.left, clear.right),
    y: pan.y + slide(top, top + cellSize, clear.top, clear.bottom),
  };
}

/** The thread seen at a square, through every visible layer. */
export function threadAt(layers: Layer[], at: Square): string | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const thread = layers[i].visible ? layers[i].grid[at.y]?.[at.x] : null;
    if (thread) return thread;
  }
  return null;
}

/** "Row 3, column 12. 321 Red", counted from 1 as a chart is. */
export function describeSquare(layers: Layer[], at: Square): string {
  const thread = threadAt(layers, at);
  const name = thread && getDmcColorByNumber(thread)?.name;
  return `Row ${at.y + 1}, column ${at.x + 1}. ${thread ? [thread, name].filter(Boolean).join(" ") : "No stitch"}`;
}
