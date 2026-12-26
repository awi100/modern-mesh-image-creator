// Placing hand-charted things: lettering, monograms, motifs and borders.
//
// They float over the canvas like a shape does, but − and + can't scale them
// freely: a chart is enlarged by whole numbers, and a border is refitted, never
// enlarged. So each one is held as a list of steps it can be drawn at, and −
// and + move along that list.
//
// Pure and DOM-free.

import { borderGrid, borderMinimum, type Border } from "./borders";
import { chartToGrid, enlarge, SIZES, type ChartColors } from "./chart-art";
import { centredPosition, clampPosition, resizeAboutCentre } from "./image-layer";
import type { PixelGrid } from "./layer-import";
import type { Motif } from "./motifs";
import { getDmcColorByNumber, type DmcColor } from "./dmc-pearl-cotton";
import { unsoldColors, type ThreadType } from "./threads";

export interface ChartSource {
  /** What the placement bar calls it. */
  kind: "text" | "shape";
  /** The stitches at a step; a higher step is larger. Null past either end. */
  render: (step: number) => PixelGrid | null;
}

export interface PlacedChart {
  source: ChartSource;
  step: number;
  pixels: PixelGrid;
  width: number;
  height: number;
  placedPosition: { x: number; y: number };
}

interface Canvas {
  width: number;
  height: number;
}

function drawn(source: ChartSource, step: number, canvas: Canvas) {
  const pixels = source.render(step);
  const width = pixels?.[0]?.length ?? 0;
  if (!pixels || width === 0 || width > canvas.width || pixels.length > canvas.height) return null;
  return { source, step, pixels, width, height: pixels.length };
}

/** Start placing, in the middle of the canvas. Null if it is larger than the canvas. */
export function placeChart(source: ChartSource, step: number, canvas: Canvas): PlacedChart | null {
  const at = drawn(source, step, canvas);
  return at && { ...at, placedPosition: centredPosition(at, canvas.width, canvas.height) };
}

/** One press of − or +, about its own middle. The same object back when there is no such size. */
export function stepChart(placed: PlacedChart, direction: number, canvas: Canvas): PlacedChart {
  const next = drawn(placed.source, placed.step + Math.sign(direction), canvas);
  if (!next) return placed;
  return {
    ...next,
    placedPosition: resizeAboutCentre(placed.placedPosition, placed, next, canvas.width, canvas.height),
  };
}

/** Whether − and + have anywhere to go: another size there is, and that the canvas holds. */
export function stepsLeft(placed: PlacedChart, canvas: Canvas) {
  return { smaller: stepChart(placed, -1, canvas) !== placed, larger: stepChart(placed, 1, canvas) !== placed };
}

/** A click or a drag: it always stays whole on the canvas. */
export function moveChart(placed: PlacedChart, to: { x: number; y: number }, canvas: Canvas): PlacedChart {
  return { ...placed, placedPosition: clampPosition(to, placed, canvas.width, canvas.height) };
}

/** Something drawn at each of `sizes`; a step is a place in that list. */
export function sizedSource(
  kind: ChartSource["kind"],
  sizes: readonly number[],
  draw: (size: number) => PixelGrid,
): ChartSource {
  return { kind, render: (step) => (sizes[step] === undefined ? null : draw(sizes[step])) };
}

export function motifGrid(motif: Motif, size: number, colors: ChartColors): PixelGrid {
  return enlarge(chartToGrid(motif.rows, colors), size, null);
}

export function motifSource(motif: Motif, colors: ChartColors): ChartSource {
  return sizedSource("shape", SIZES, (size) => motifGrid(motif, size, colors));
}

/** The furthest in from the edge a border can go. Negative when it doesn't fit at all. */
export function maxInset(border: Border, size: number, canvas: Canvas): number {
  return Math.floor((Math.min(canvas.width, canvas.height) - borderMinimum(border, size)) / 2);
}

/** A border's steps are its insets, counted back from the canvas edge: + is one stitch out. */
export function borderSource(border: Border, size: number, colors: ChartColors, canvas: Canvas): ChartSource {
  return {
    kind: "shape",
    render: (step) =>
      step > 0 ? null : borderGrid(border, canvas.width + 2 * step, canvas.height + 2 * step, size, colors),
  };
}

/** A chart's colors in a thread they may not all be sold in: the nearest that is, each different. */
export function colorsForThread(colors: ChartColors, thread: ThreadType): ChartColors {
  const used = [...new Set(Object.values(colors))].map(getDmcColorByNumber).filter((c): c is DmcColor => !!c);
  const swaps = new Map(unsoldColors(thread, used).map((u) => [u.color.dmcNumber, u.closest.dmcNumber]));
  return Object.fromEntries(Object.entries(colors).map(([key, dmc]) => [key, swaps.get(dmc) ?? dmc]));
}
