// Which finished shape each design is drawn inside (canvas-shapes.ts).
//
// Kept by this browser, not with the design: it is a guide to draw by, like
// the photo behind the stitches (useTracePhoto). It isn't there on another
// device, which the chooser says.

import { getCanvasShape, type CanvasShapeId } from "./canvas-shapes";

export const SHAPES_KEY = "modernmesh_canvas_shapes";
/** The least recently chosen go past this many. */
export const MAX_SHAPES = 200;

/** [design id, shape], oldest first. Anything unreadable is dropped. */
function readAll(): [string, CanvasShapeId][] {
  const kept: unknown = JSON.parse(localStorage.getItem(SHAPES_KEY) ?? "[]");
  if (!Array.isArray(kept)) return [];
  return kept.filter((e): e is [string, CanvasShapeId] => Array.isArray(e) && typeof e[0] === "string" && !!getCanvasShape(e[1]));
}

export function readShape(designId: string): CanvasShapeId | null {
  try {
    return readAll().find(([id]) => id === designId)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** False when it could not be kept (storage full or blocked). */
export function keepShape(designId: string, shape: CanvasShapeId | null): boolean {
  try {
    if (readShape(designId) === shape) return true;
    const others = readAll().filter(([id]) => id !== designId);
    const next = shape ? [...others, [designId, shape]].slice(-MAX_SHAPES) : others;
    localStorage.setItem(SHAPES_KEY, JSON.stringify(next));
    return true;
  } catch {
    // Nothing chosen is nothing lost.
    return shape === null;
  }
}
