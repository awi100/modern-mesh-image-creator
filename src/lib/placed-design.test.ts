import { describe, it, expect } from "vitest";
import {
  designLayerSource,
  designStartPosition,
  designStartSize,
  renderGridAtSize,
  trimToStitches,
} from "./placed-design";
import { scaledImageSize, stampOnCanvas, stepImageScale } from "./image-layer";
import type { PixelGrid } from "./layer-import";

/** A `w` x `h` blank canvas with a filled `mw` x `mh` motif at (mx, my), coloured by position. */
function designWithMotif(w: number, h: number, mx: number, my: number, mw: number, mh: number): PixelGrid {
  const grid: PixelGrid = Array.from({ length: h }, () => Array<string | null>(w).fill(null));
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      grid[my + y][mx + x] = (x + y) % 3 === 0 ? "310" : (x + y) % 3 === 1 ? "666" : "B5200";
    }
  }
  return grid;
}

describe("trimToStitches", () => {
  it("cuts away the blank canvas around the motif and says where it was", () => {
    const grid = designWithMotif(20, 15, 4, 3, 6, 5);
    const trimmed = trimToStitches(grid)!;
    expect(trimmed.offset).toEqual({ x: 4, y: 3 });
    expect(trimmed.grid.length).toBe(5);
    expect(trimmed.grid.every((r) => r.length === 6)).toBe(true);
    expect(trimmed.grid[0][0]).toBe(grid[3][4]);
    expect(trimmed.grid[4][5]).toBe(grid[7][9]);
  });

  it("keeps blank stitches INSIDE the motif", () => {
    const grid: PixelGrid = [
      [null, null, null, null],
      [null, "310", null, "310"],
      [null, null, null, null],
      [null, "310", null, null],
    ];
    expect(trimToStitches(grid)!.grid).toEqual([
      ["310", null, "310"],
      [null, null, null],
      ["310", null, null],
    ]);
  });

  it("returns null for a design with no stitches", () => {
    expect(trimToStitches([[null, null], [null, null]])).toBeNull();
    expect(trimToStitches([])).toBeNull();
  });

  it("makes ragged rows rectangular", () => {
    const trimmed = trimToStitches([["310"], [null, null, "666"]])!;
    expect(trimmed.grid).toEqual([
      ["310", null, null],
      [null, null, "666"],
    ]);
  });
});

describe("designStartSize", () => {
  it("is the motif's own size when it fits", () => {
    const source = designLayerSource("Lobster", designWithMotif(112, 112, 30, 20, 40, 60))!;
    expect(designStartSize(source, 112, 112)).toEqual({ width: 40, height: 60 });
  });

  it("is shrunk to fit, proportions kept, when the motif is bigger than the canvas", () => {
    const source = designLayerSource("Big", designWithMotif(200, 100, 0, 0, 200, 100))!;
    expect(designStartSize(source, 112, 112)).toEqual({ width: 112, height: 56 });
  });

  it("is never larger than the motif, however big the canvas", () => {
    const source = designLayerSource("Small", designWithMotif(30, 30, 5, 5, 10, 8))!;
    const start = designStartSize(source, 112, 112);
    expect(start).toEqual({ width: 10, height: 8 });
    // + at the start size does nothing: the scale is already 1.
    expect(stepImageScale(1, +1)).toBe(1);
    expect(scaledImageSize(start, 1)).toEqual(start);
  });
});

describe("designStartPosition", () => {
  it("goes where it was when the canvas is the same size as the design it came from", () => {
    const source = designLayerSource("Motif", designWithMotif(112, 112, 30, 20, 40, 60))!;
    const size = designStartSize(source, 112, 112);
    expect(designStartPosition(source, size, 112, 112)).toEqual({ x: 30, y: 20 });
  });

  it("is centred on a canvas of a different size", () => {
    const source = designLayerSource("Motif", designWithMotif(112, 112, 0, 0, 40, 60))!;
    const size = designStartSize(source, 100, 80);
    expect(designStartPosition(source, size, 100, 80)).toEqual({ x: 30, y: 10 });
  });

  it("is centred when it had to be shrunk, even on a same-size canvas", () => {
    const source = designLayerSource("Full", designWithMotif(50, 50, 0, 0, 50, 50))!;
    expect(designStartPosition(source, { width: 25, height: 25 }, 50, 50)).toEqual({ x: 12, y: 12 });
  });
});

describe("renderGridAtSize", () => {
  it("is a stitch-for-stitch copy at the design's own size", () => {
    const source = designLayerSource("Motif", designWithMotif(60, 60, 7, 9, 23, 17))!;
    expect(renderGridAtSize(source.grid, 23, 17)).toEqual(source.grid);
  });

  it("returns exactly the size asked for, every row the same length", () => {
    const source = designLayerSource("Motif", designWithMotif(60, 60, 0, 0, 40, 30))!;
    const out = renderGridAtSize(source.grid, 19, 14);
    expect(out.length).toBe(14);
    expect(out.every((r) => r.length === 19)).toBe(true);
  });

  it("only ever uses threads the design already has", () => {
    const source = designLayerSource("Motif", designWithMotif(60, 60, 0, 0, 40, 30))!;
    const used = new Set(renderGridAtSize(source.grid, 13, 9).flat().filter(Boolean));
    for (const dmc of used) expect(["310", "666", "B5200"]).toContain(dmc);
  });

  it("halving keeps every other stitch", () => {
    const grid: PixelGrid = [
      ["a", "b", "c", "d"],
      ["e", "f", "g", "h"],
      ["i", "j", "k", "l"],
      ["m", "n", "o", "p"],
    ];
    expect(renderGridAtSize(grid, 2, 2)).toEqual([
      ["f", "h"],
      ["n", "p"],
    ]);
  });

  it("drawing from the saved stitches means − then + puts back exactly what was there", () => {
    const source = designLayerSource("Motif", designWithMotif(60, 60, 0, 0, 40, 30))!;
    const start = designStartSize(source, 112, 112);
    const smaller = stepImageScale(1, -1);
    renderGridAtSize(source.grid, scaledImageSize(start, smaller).width, scaledImageSize(start, smaller).height);
    const back = stepImageScale(smaller, +1);
    const size = scaledImageSize(start, back);
    expect(renderGridAtSize(source.grid, size.width, size.height)).toEqual(source.grid);
  });

  it("ends up on the new layer where it was placed, nothing else touched", () => {
    const original = designWithMotif(112, 112, 30, 20, 40, 60);
    const source = designLayerSource("Motif", original)!;
    const size = designStartSize(source, 112, 112);
    const at = designStartPosition(source, size, 112, 112);
    const layer = stampOnCanvas(renderGridAtSize(source.grid, size.width, size.height), at.x, at.y, 112, 112);
    // Same canvas, own size: the layer is the design it came from.
    expect(layer).toEqual(original);
  });
});

describe("designLayerSource", () => {
  it("is null for a design with nothing stitched", () => {
    expect(designLayerSource("Empty", [[null]])).toBeNull();
  });

  it("falls back to a name when the design's is blank", () => {
    expect(designLayerSource("  ", [["310"]])!.name).toBe("Imported design");
  });

  it("remembers the size of the design it came from", () => {
    expect(designLayerSource("M", designWithMotif(36, 63, 2, 2, 5, 5))!.sourceSize).toEqual({ width: 36, height: 63 });
  });
});
