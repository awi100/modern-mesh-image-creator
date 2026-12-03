import { describe, it, expect } from "vitest";
import { placeGrid, gridSize, isGridEmpty, nextLayerName, PixelGrid } from "./layer-import";

/** Build a grid of a solid colour, for counting. */
function solid(width: number, height: number, color = "310"): PixelGrid {
  return Array.from({ length: height }, () => Array<string | null>(width).fill(color));
}

function countFilled(grid: PixelGrid): number {
  return grid.reduce((n, row) => n + row.filter(Boolean).length, 0);
}

function isRectangular(grid: PixelGrid, width: number, height: number): boolean {
  return grid.length === height && grid.every((row) => row.length === width);
}

describe("gridSize", () => {
  it("measures a rectangular grid", () => {
    expect(gridSize(solid(5, 3))).toEqual({ width: 5, height: 3 });
  });

  it("reports the widest row of a ragged grid", () => {
    expect(gridSize([[null], [null, null, null]])).toEqual({ width: 3, height: 2 });
  });

  it("handles an empty grid", () => {
    expect(gridSize([])).toEqual({ width: 0, height: 0 });
  });
});

describe("isGridEmpty", () => {
  it("is true for a grid of nulls", () => {
    expect(isGridEmpty(Array.from({ length: 3 }, () => [null, null, null]))).toBe(true);
  });

  it("is false as soon as one stitch exists", () => {
    const g: PixelGrid = [
      [null, null],
      [null, "310"],
    ];
    expect(isGridEmpty(g)).toBe(false);
  });

  it("is true for an empty grid", () => {
    expect(isGridEmpty([])).toBe(true);
  });
});

describe("placeGrid", () => {
  it("always returns exactly the destination size, with even rows", () => {
    for (const [w, h] of [[10, 10], [112, 112], [7, 20], [1, 1]] as const) {
      expect(isRectangular(placeGrid(solid(5, 5), w, h), w, h), `${w}x${h}`).toBe(true);
    }
  });

  it("keeps a same-size source byte for byte", () => {
    const src: PixelGrid = [
      ["310", null],
      [null, "909"],
    ];
    expect(placeGrid(src, 2, 2)).toEqual(src);
  });

  it("centres a smaller source without scaling it", () => {
    const out = placeGrid(solid(2, 2), 6, 6, "fit");
    expect(countFilled(out)).toBe(4);
    // Offset (6-2)/2 = 2 on both axes.
    expect(out[2][2]).toBe("310");
    expect(out[3][3]).toBe("310");
    expect(out[1][1]).toBeNull();
    expect(out[4][4]).toBeNull();
  });

  it("never enlarges a small source to fill the canvas", () => {
    // 2x2 into 20x20 stays 2x2 — upscaling a pixel grid invents nothing.
    expect(countFilled(placeGrid(solid(2, 2), 20, 20, "fit"))).toBe(4);
  });

  it("fit shrinks an oversized source so all of it survives", () => {
    const out = placeGrid(solid(100, 100), 10, 10, "fit");
    expect(countFilled(out)).toBe(100); // the whole 10x10 canvas
    expect(isRectangular(out, 10, 10)).toBe(true);
  });

  it("fit preserves the source aspect ratio", () => {
    // 100 wide x 50 tall into a 20x20 box -> 20x10, centred vertically.
    const out = placeGrid(solid(100, 50), 20, 20, "fit");
    const filledRows = out.map((row) => row.some(Boolean));
    expect(filledRows.filter(Boolean).length).toBe(10);
    expect(filledRows[0]).toBe(false);
    expect(filledRows[19]).toBe(false);
    expect(filledRows[10]).toBe(true);
  });

  it("center crops an oversized source around its middle, not its corner", () => {
    // A 10x10 source whose only stitch is dead centre must survive a crop to 4x4.
    const src: PixelGrid = Array.from({ length: 10 }, () => Array<string | null>(10).fill(null));
    src[5][5] = "909";
    const out = placeGrid(src, 4, 4, "center");
    expect(countFilled(out)).toBe(1);
    // offset = (4-10)/2 = -3, so source (5,5) lands at (2,2).
    expect(out[2][2]).toBe("909");
  });

  it("center leaves an oversized source at its own scale", () => {
    // 20x20 solid cropped to 6x6 fills the whole 6x6 — no shrinking.
    expect(countFilled(placeGrid(solid(20, 20), 6, 6, "center"))).toBe(36);
  });

  it("writes null cells as transparent rather than painting over them", () => {
    // This is what makes it a LAYER: a hole in the source stays a hole.
    const src: PixelGrid = [
      ["310", null],
      [null, "310"],
    ];
    const out = placeGrid(src, 2, 2);
    expect(out[0][1]).toBeNull();
    expect(out[1][0]).toBeNull();
  });

  it("survives a ragged source without throwing or going ragged", () => {
    const src: PixelGrid = [["310"], ["310", "310", "310"], []];
    const out = placeGrid(src, 8, 8);
    expect(isRectangular(out, 8, 8)).toBe(true);
    expect(countFilled(out)).toBe(4);
  });

  it("returns an empty canvas for an empty source", () => {
    const out = placeGrid([], 5, 5);
    expect(isRectangular(out, 5, 5)).toBe(true);
    expect(isGridEmpty(out)).toBe(true);
  });

  it("returns nothing for a zero-sized destination instead of throwing", () => {
    expect(placeGrid(solid(4, 4), 0, 0)).toEqual([]);
  });

  it("does not drop every stitch of a 1-pixel-wide source", () => {
    const out = placeGrid(solid(1, 100), 10, 10, "fit");
    expect(countFilled(out)).toBeGreaterThan(0);
  });
});

describe("nextLayerName", () => {
  it("uses the name as-is when it is free", () => {
    expect(nextLayerName(["Layer 1"], "Fenway Frank")).toBe("Fenway Frank");
  });

  it("suffixes a duplicate", () => {
    expect(nextLayerName(["Fenway Frank"], "Fenway Frank")).toBe("Fenway Frank 2");
    expect(nextLayerName(["Fenway Frank", "Fenway Frank 2"], "Fenway Frank")).toBe("Fenway Frank 3");
  });

  it("ignores case and surrounding space when checking", () => {
    expect(nextLayerName(["  fenway frank "], "Fenway Frank")).toBe("Fenway Frank 2");
  });

  it("falls back to a usable name for blank input", () => {
    expect(nextLayerName([], "   ")).toBe("Layer");
  });
});
