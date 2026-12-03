import type { Tool } from "./store";

/**
 * Which editor tools paint continuously while the pointer is held down.
 *
 * This exists because the canvas armed its drag machinery for EVERY tool.
 * `handleDrawStart` set `isDrawing = true` and recorded an anchor position
 * whatever you had selected, including click-once tools like fill, eyedropper
 * and the magic wand — and `handleMouseUp` had three early returns (shape
 * drag, move-selection, pan) that bailed out before clearing it.
 *
 * Reaching that state is ordinary use: make a selection and drag it, or place
 * a shape, and mouse-up leaves `isDrawing` stuck on. Switch to the eraser and
 * simply MOVE THE POINTER — no button pressed — and `handleDrawMove` runs,
 * draws a Bresenham line from the stale anchor to wherever you are hovering,
 * and erases every cell along it. The further you move, the more it takes.
 * That is the "erases parts in bulk" report.
 *
 * Two rules, enforced here so neither can drift:
 *  - only a drag tool may arm the pointer-drag state;
 *  - only a drag tool may act on a pointer-move.
 *
 * `select` is a drag tool: it drags out a marquee. It paints nothing, but it
 * does need the anchor.
 */
const DRAG_TOOLS: ReadonlySet<Tool> = new Set<Tool>([
  "pencil",
  "brush",
  "eraser",
  "rectangle",
  "select",
]);

/** Tools that paint or drag continuously between pointer-down and pointer-up. */
export function isDragTool(tool: Tool): boolean {
  return DRAG_TOOLS.has(tool);
}

/**
 * Should a pointer-down with this tool arm the drag state (isDrawing + anchor)?
 *
 * Click-once tools must not: there is nothing to continue on move, and an
 * anchor they leave behind is what a later drag tool interpolates from.
 */
export function armsPointerDrag(tool: Tool): boolean {
  return isDragTool(tool);
}

/**
 * Should a pointer-move act, given the tool and whether a drag is in progress?
 *
 * Belt and braces with `armsPointerDrag`: the tool can change between
 * pointer-down and pointer-move (press with select, switch to eraser with a
 * keyboard shortcut, keep moving), and in that case the anchor belongs to a
 * different tool than the one now painting.
 */
export function shouldContinueDrag(tool: Tool, isDrawing: boolean): boolean {
  return isDrawing && isDragTool(tool);
}

/**
 * What colour should a fill click flood with — and should it flood at all?
 *
 * The fill tool passed `currentColor?.dmcNumber || null` straight to
 * `fillArea`, and a null there means ERASE: one click would clear a whole
 * region. Nothing in the editor currently leaves `currentColor` unset — the
 * store starts it on a real colour and nothing clears it — so this is a guard
 * on the shape of that bug rather than a path anyone has hit. It is cheap, and
 * a flood-erase is not an error you can see coming before it happens.
 *
 * Erasing a whole region is still reachable with the eraser; it just has to be
 * asked for, instead of being what a missing colour quietly turns fill into.
 */
export function resolveFillColor(
  currentColor: string | null | undefined,
): { color: string | null; allowed: boolean } {
  if (!currentColor) return { color: null, allowed: false };
  return { color: currentColor, allowed: true };
}
