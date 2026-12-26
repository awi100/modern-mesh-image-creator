import { describe, expect, it } from "vitest";
import { BORDERS } from "./borders";
import { SIZES } from "./chart-art";
import { borderSource, colorsForThread, maxInset, motifSource, moveChart, placeChart, stepChart, stepsLeft } from "./chart-placement";
import { MOTIFS } from "./motifs";
import { useEditorStore } from "./store";
import { isSoldIn, THREAD_TYPES } from "./threads";

const heart = MOTIFS.find((m) => m.id === "heart")!;
const inBounds = (p: { width: number; height: number; placedPosition: { x: number; y: number } }, c: { width: number; height: number }) =>
  p.placedPosition.x >= 0 && p.placedPosition.y >= 0 &&
  p.placedPosition.x + p.width <= c.width && p.placedPosition.y + p.height <= c.height;

describe("placing a motif", () => {
  const canvas = { width: 72, height: 60 };
  const source = motifSource(heart, heart.colors);

  it("starts in the middle and steps through the whole sizes", () => {
    let placed = placeChart(source, 0, canvas)!;
    expect(placed.placedPosition).toEqual({ x: 27, y: 22 });
    const widths = [placed.width];
    for (let i = 0; i < 8; i++) {
      placed = stepChart(placed, 0.25, canvas);
      expect(inBounds(placed, canvas)).toBe(true);
      widths.push(placed.width);
    }
    // 17x16: three times is 48 tall and fits in 60, four times doesn't.
    expect([...new Set(widths)]).toEqual([17, 34, 51]);
    for (let i = 0; i < 8; i++) placed = stepChart(placed, -0.25, canvas);
    expect(placed.width).toBe(17);
  });

  it("says when − and + have run out", () => {
    let placed = placeChart(source, 0, canvas)!;
    expect(stepsLeft(placed, canvas)).toEqual({ smaller: false, larger: true });
    placed = stepChart(placed, 1, canvas);
    expect(stepsLeft(placed, canvas)).toEqual({ smaller: true, larger: true });
    placed = stepChart(placed, 1, canvas);
    expect(stepsLeft(placed, canvas)).toEqual({ smaller: true, larger: false });
    expect(stepsLeft(placeChart(source, 0, { width: 20, height: 20 })!, { width: 20, height: 20 })).toEqual({ smaller: false, larger: false });
  });

  it("stays whole on the canvas wherever it is put", () => {
    const placed = placeChart(source, 1, canvas)!;
    for (const to of [{ x: -50, y: -50 }, { x: 71, y: 59 }, { x: 10, y: 200 }]) {
      expect(inBounds(moveChart(placed, to, canvas), canvas)).toBe(true);
    }
    const corner = moveChart(placeChart(source, 0, canvas)!, { x: 71, y: 59 }, canvas);
    expect(inBounds(stepChart(corner, 1, canvas), canvas)).toBe(true);
  });

  it("won't start larger than the canvas", () => {
    expect(placeChart(source, 0, { width: 16, height: 60 })).toBeNull();
    expect(placeChart(source, SIZES.length, canvas)).toBeNull();
  });
});

describe("placing a border", () => {
  it("moves in and out from the edge, always centered", () => {
    for (const canvas of [{ width: 72, height: 72 }, { width: 41, height: 90 }]) {
      for (const border of BORDERS) {
        const source = borderSource(border, 1, border.colors, canvas);
        let placed = placeChart(source, -3, canvas)!;
        expect(placed.placedPosition).toEqual({ x: 3, y: 3 });
        placed = stepChart(placed, -1, canvas);
        expect(placed.placedPosition).toEqual({ x: 4, y: 4 });
        for (let i = 0; i < 10; i++) placed = stepChart(placed, 1, canvas);
        expect(placed).toMatchObject({ ...canvas, placedPosition: { x: 0, y: 0 } });
        for (let i = 0; i < 60; i++) placed = stepChart(placed, -1, canvas);
        const furthest = maxInset(border, 1, canvas);
        expect(placed.placedPosition).toEqual({ x: furthest, y: furthest });
      }
    }
  });
});

it("fits a chart's colors to the design's thread without merging any", () => {
  for (const { colors } of [...MOTIFS, ...BORDERS]) {
    for (const thread of THREAD_TYPES) {
      const fitted = Object.values(colorsForThread(colors, thread));
      expect(fitted.filter((dmc) => !isSoldIn(thread, dmc))).toEqual([]);
      expect(new Set(fitted).size).toBe(new Set(Object.values(colors)).size);
    }
  }
});

it("goes onto the layer in one step of undo", () => {
  const store = useEditorStore.getState();
  store.initializeGrid(60, 50);
  const canvas = { width: 60, height: 50 };
  const placed = placeChart(borderSource(BORDERS[2], 1, BORDERS[2].colors, canvas), -2, canvas)!;
  const stitches = () => useEditorStore.getState().layers.flatMap((l) => l.grid.flat()).filter(Boolean).length;
  expect(stitches()).toBe(0);
  store.applyPixelOverlay(placed.pixels, placed.placedPosition.x, placed.placedPosition.y);
  expect(stitches()).toBe(placed.pixels.flat().filter(Boolean).length);
  useEditorStore.getState().undo();
  expect(stitches()).toBe(0);
  useEditorStore.getState().redo();
  expect(stitches()).toBeGreaterThan(0);
});
