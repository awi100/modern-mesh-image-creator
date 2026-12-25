import { describe, expect, it } from "vitest";
import { CANVAS_SHAPES, checkShape, edgeFill, outlineFootprint, placeShape, shapeArea, type CanvasShapeId } from "./canvas-shapes";
import { circleFootprint, type Cell } from "./round-canvas";
import { compositeLayers, type PixelGrid } from "./color-utils";
import { useEditorStore } from "./store";

const SIZES: [number, number][] = [[72, 72], [25, 34], [90, 36], [36, 648], [18, 18], [101, 60]];
const ids = CANVAS_SHAPES.map((s) => s.id);
const flip = (f: boolean[][]) => f.map((r) => [...r].reverse());

function inside(outline: Cell[], x: number, y: number) {
  let odd = false;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    if (a.y > y !== b.y > y && x < a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y)) odd = !odd;
  });
  return odd;
}

describe.each(ids)("%s", (id) => {
  it.each(SIZES)("fits a %i x %i canvas, centered", (w, h) => {
    const { outline, width, height } = placeShape(id, w, h);
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    expect(Math.min(...xs)).toBeCloseTo((w - width) / 2, 1);
    expect(Math.max(...xs)).toBeCloseTo((w + width) / 2, 1);
    expect(Math.min(...ys)).toBeCloseTo((h - height) / 2, 1);
    expect(Math.max(...ys)).toBeCloseTo((h + height) / 2, 1);
    expect(width).toBeLessThanOrEqual(w);
    expect(height).toBeLessThanOrEqual(h);
  });

  it("covers every stitch any part of it covers, and no other", () => {
    const [w, h] = [30, 42];
    const { outline, footprint } = shapeArea(id, w, h);
    const N = 12;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let any = false;
        for (let i = 0; i < N * N && !any; i++) any = inside(outline, x + ((i % N) + 0.5) / N, y + (Math.floor(i / N) + 0.5) / N);
        if (any) expect(footprint[y][x], `${x},${y}`).toBe(true);
        // A sliver can fall between the points tried, but only along the line.
        else if (footprint[y][x]) {
          const near = outline.some((a, i) => {
            const b = outline[(i + 1) % outline.length];
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            for (let d = 0; d <= length; d += 0.02) {
              const px = a.x + ((b.x - a.x) * d) / (length || 1);
              const py = a.y + ((b.y - a.y) * d) / (length || 1);
              if (px > x - 0.01 && px < x + 1.01 && py > y - 0.01 && py < y + 1.01) return true;
            }
            return false;
          });
          expect(near, `${x},${y}`).toBe(true);
        }
      }
    }
  });
});

describe("footprints", () => {
  it("round is exactly the round guide's circle", () => {
    for (const [w, h] of SIZES.slice(0, 5)) {
      expect(shapeArea("round", w, h).footprint).toEqual(circleFootprint(w, h, Math.min(w, h)));
    }
  });

  it("the outline of a circle gives that circle too", () => {
    // Two separate methods: a polygon's crossings, and distance from the center.
    const byOutline = outlineFootprint(placeShape("round", 72, 72).outline, 72, 72).flat();
    const byDistance = circleFootprint(72, 72, 72).flat();
    expect(byOutline.filter((c, i) => c !== byDistance[i])).toHaveLength(0);
  });

  it.each([["stocking-left", "stocking-right"], ["mitten-left", "mitten-right"]] as const)("%s is %s turned over", (a, b) => {
    expect(shapeArea(a, 60, 70).footprint).toEqual(flip(shapeArea(b, 60, 70).footprint));
  });

  it.each(["heart", "bell", "oval", "coaster", "key-fob", "belt"] as const)("%s is the same both sides, odd and even", (id) => {
    for (const w of [40, 41]) {
      const { footprint } = shapeArea(id, w, 60);
      expect(footprint).toEqual(flip(footprint));
    }
  });

  it("does not spill a row past a straight side", () => {
    // 3 across on an even canvas would put both sides mid-stitch.
    const belt = shapeArea("belt", 36, 28);
    expect(belt.footprintCount).toBe(belt.width * belt.height);
  });

  it("lies long pieces along the canvas", () => {
    expect(placeShape("belt", 648, 36)).toMatchObject({ width: 648, height: 36 });
    expect(placeShape("belt", 36, 648)).toMatchObject({ width: 36, height: 648 });
  });

  it("dims exactly what is outside", () => {
    const { outside, footprint, footprintCount } = shapeArea("heart", 30, 40);
    expect(outside.reduce((n, r) => n + r.width, 0)).toBe(30 * 40 - footprintCount);
    for (const r of outside) for (let x = r.x; x < r.x + r.width; x++) expect(footprint[r.y][x]).toBe(false);
  });
});

/** The piece stitched, except where it is within `short` stitches of the edge. */
function drawnShort(id: CanvasShapeId, short: number, w = 60, h = 80) {
  const area = shapeArea(id, w, h);
  const grid: PixelGrid = area.depth.map((row) => row.map((d) => (d > short * 3 ? "310" : null)));
  return { area, grid };
}

describe("the edge", () => {
  it("an empty canvas has no gaps, only stitches to draw", () => {
    const area = shapeArea("stocking-left", 60, 80);
    const grid: PixelGrid = area.depth.map((r) => r.map(() => null));
    expect(checkShape(grid, area)).toEqual({ edgeGaps: [], holes: [], unstitched: area.footprintCount });
  });

  it.each(ids.flatMap((id) => [1, 2, 3].map((n) => [id, n] as const)))("%s drawn %i short is filled in one go", (id, short) => {
    const { area, grid } = drawnShort(id, short);
    const { edgeGaps, holes, unstitched } = checkShape(grid, area);
    expect(holes).toEqual([]);
    expect(unstitched).toBe(0);
    expect(edgeGaps.length).toBeGreaterThan(0);
    const fill = edgeFill(grid, area, edgeGaps);
    const done = grid.map((r, y) => r.map((c, x) => c ?? fill[y][x]));
    expect(checkShape(done, area)).toEqual({ edgeGaps: [], holes: [], unstitched: 0 });
    // Never past the edge.
    fill.forEach((r, y) => r.forEach((c, x) => c && expect(area.footprint[y][x]).toBe(true)));
  });

  it("filling beside one motif doesn't open new gaps along the edge", () => {
    const area = shapeArea("coaster", 60, 60);
    const grid: PixelGrid = area.depth.map((r) => r.map(() => null));
    for (let y = 2; y < 8; y++) for (let x = 25; x < 35; x++) grid[y][x] = "666";
    const first = checkShape(grid, area);
    // The two rows between it and the edge, no wider than it is.
    expect(first.edgeGaps).toHaveLength(20);
    const fill = edgeFill(grid, area, first.edgeGaps);
    const done = grid.map((r, y) => r.map((c, x) => c ?? fill[y][x]));
    expect(checkShape(done, area).edgeGaps).toEqual([]);
  });

  it("takes the color just inside", () => {
    const { area, grid } = drawnShort("coaster", 1, 40, 40);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 20; x++) if (grid[y][x]) grid[y][x] = "666";
    const fill = edgeFill(grid, area, checkShape(grid, area).edgeGaps);
    expect(fill[20][0]).toBe("666");
    expect(fill[20][39]).toBe("310");
  });

  it("a bare edge is a gap even when stitches run past the outline", () => {
    const area = shapeArea("heart", 40, 40);
    const grid: PixelGrid = area.depth.map((r) => r.map(() => "310"));
    const y = 30;
    const x = area.footprint[y].indexOf(true);
    grid[y][x] = null;
    expect(checkShape(grid, area)).toEqual({ edgeGaps: [{ x, y }], holes: [], unstitched: 0 });
  });

  it("marks a small hole and never fills it, but not a whole bare middle", () => {
    const { area, grid } = drawnShort("coaster", 0, 40, 40);
    grid[20][20] = null;
    expect(checkShape(grid, area)).toEqual({ edgeGaps: [], holes: [{ x: 20, y: 20 }], unstitched: 0 });
    // A border drawn first
    for (let y = 5; y < 35; y++) for (let x = 5; x < 35; x++) grid[y][x] = null;
    expect(checkShape(grid, area)).toEqual({ edgeGaps: [], holes: [], unstitched: 900 });
  });
});

it("a 300 x 300 canvas is checked quickly", () => {
  const { area, grid } = drawnShort("stocking-left", 3, 300, 300);
  const start = performance.now();
  for (let i = 0; i < 5; i++) checkShape(compositeLayers([{ grid, visible: true, opacity: 1 }], 300, 300), area);
  const each = (performance.now() - start) / 5;
  console.info(`checkShape 300x300: ${each.toFixed(1)} ms`);
  expect(each).toBeLessThan(250);
});

it("the outline belongs to one design: opening another looks its own up", () => {
  const S = () => useEditorStore.getState();
  S().reset();
  expect(S().canvasShape).toBeNull();
  useEditorStore.setState({ canvasShape: "heart", isDirty: false });
  S().setDesignInfo({ designId: "a" });
  S().setDesignInfo({ widthInches: 4, heightInches: 4 });
  expect(S().canvasShape).toBe("heart");
  S().setDesignInfo({ designId: "b" }, true);
  expect(S().canvasShape).toBeUndefined();
});
