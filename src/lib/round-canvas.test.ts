import { describe, expect, it } from "vitest";
import { checkRound, circleFootprint, looksRound, rimFill, rimFillTarget, roundDiameter } from "./round-canvas";
import { getShapeById, renderShape } from "./shapes";
import type { PixelGrid } from "./color-utils";

const W = 72; // a 4in round at 18 mesh

function disc(size: number, colour = "A"): PixelGrid {
  // The Circle shape, as a designer would stamp it for an ornament background.
  const pixels = renderShape(getShapeById("circle")!, size, size);
  return pixels.map((row) => row.map((on) => (on ? colour : null)));
}

function overlay(base: PixelGrid, top: PixelGrid): PixelGrid {
  return base.map((row, y) => row.map((c, x) => top[y][x] ?? c));
}

describe("circleFootprint", () => {
  const fp = circleFootprint(W, W, W);

  it("covers every point of the circle", () => {
    // Sample the disc densely: each point must land in a covered cell.
    const r = W / 2;
    for (let i = 0; i < 20000; i++) {
      const a = (i * 2.399963) % (2 * Math.PI); // golden angle
      const t = Math.sqrt((i + 0.5) / 20000) * r * 0.99999;
      const x = Math.floor(r + t * Math.cos(a));
      const y = Math.floor(r + t * Math.sin(a));
      expect(fp[y][x]).toBe(true);
    }
    // ...including right at the rim, all the way round
    for (let d = 0; d < 3600; d++) {
      const a = (d / 3600) * 2 * Math.PI;
      const x = Math.floor(r + (r - 1e-6) * Math.cos(a));
      const y = Math.floor(r + (r - 1e-6) * Math.sin(a));
      expect(fp[y][x]).toBe(true);
    }
  });

  it("covers nothing the circle does not reach", () => {
    const r = W / 2;
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        if (!fp[y][x]) continue;
        const nx = Math.max(x, Math.min(r, x + 1));
        const ny = Math.max(y, Math.min(r, y + 1));
        expect(Math.hypot(nx - r, ny - r)).toBeLessThan(r);
      }
    }
  });

  it("is symmetric, and leaves the corners bare", () => {
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        expect(fp[y][x]).toBe(fp[y][W - 1 - x]);
        expect(fp[y][x]).toBe(fp[W - 1 - y][x]);
        expect(fp[y][x]).toBe(fp[x][y]);
      }
    }
    expect(fp[0][0]).toBe(false);
    expect(fp[0][35]).toBe(true); // reaches the canvas edge at the compass points
  });

  it("is a 4in circle on a 4in canvas at every mesh", () => {
    expect(roundDiameter(72, 72)).toBe(72);
    expect(roundDiameter(52, 52)).toBe(52);
    expect(roundDiameter(72, 90)).toBe(72);
  });
});

describe("checkRound", () => {
  it("finds the rim the Circle shape leaves bare", () => {
    // This is how the ornaments came out short: a half-coverage circle.
    const check = checkRound(disc(W), W);
    expect(check.rimGaps.length).toBeGreaterThan(0);
    expect(check.holes).toEqual([]);
  });

  it("passes a design that covers the whole circle", () => {
    const fp = circleFootprint(W, W, W);
    const full: PixelGrid = fp.map((row) => row.map((on) => (on ? "A" : null)));
    const check = checkRound(full, W);
    expect(check.rimGaps).toEqual([]);
    expect(check.holes).toEqual([]);
    expect(check.footprintCount).toBe(fp.flat().filter(Boolean).length);
  });

  it("tells a hole in the picture from the rim falling short", () => {
    const fp = circleFootprint(W, W, W);
    const full: PixelGrid = fp.map((row) => row.map((on) => (on ? "A" : null)));
    full[30][40] = null; // a bare square inside the design
    full[0][35] = null; // and one at the rim
    const check = checkRound(full, W);
    expect(check.holes).toEqual([{ x: 40, y: 30 }]);
    expect(check.rimGaps).toEqual([{ x: 35, y: 0 }]);
  });

  it("counts a bare cell in the inside corner of a step as rim", () => {
    // Open to the outside only diagonally: still the rim, not a hole.
    const fp = circleFootprint(W, W, W);
    const full: PixelGrid = fp.map((row) => row.map((on) => (on ? "A" : null)));
    // find a covered cell whose only bare neighbour is diagonal
    let target: { x: number; y: number } | null = null;
    for (let y = 1; y < W - 1 && !target; y++) {
      for (let x = 1; x < W - 1 && !target; x++) {
        if (!fp[y][x]) continue;
        const side = [fp[y - 1][x], fp[y + 1][x], fp[y][x - 1], fp[y][x + 1]].every(Boolean);
        const corner = [fp[y - 1][x - 1], fp[y - 1][x + 1], fp[y + 1][x - 1], fp[y + 1][x + 1]].some((c) => !c);
        if (side && corner) target = { x, y };
      }
    }
    expect(target).not.toBeNull();
    full[target!.y][target!.x] = null;
    const check = checkRound(full, W);
    expect(check.rimGaps).toEqual([target]);
    expect(check.holes).toEqual([]);
  });

  it("does not mind stitching past the circle", () => {
    const square: PixelGrid = Array.from({ length: W }, () => Array(W).fill("A"));
    const check = checkRound(square, W);
    expect(check.rimGaps).toEqual([]);
    expect(check.holes).toEqual([]);
  });
});

describe("rimFill", () => {
  it("closes every rim gap and touches nothing else", () => {
    const grid = disc(W);
    const check = checkRound(grid, W);
    const fill = rimFill(grid, check.rimGaps);
    const gapKeys = new Set(check.rimGaps.map((g) => `${g.x},${g.y}`));
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        if (gapKeys.has(`${x},${y}`)) expect(fill[y][x]).toBe("A");
        else expect(fill[y][x]).toBeNull();
      }
    }
    expect(checkRound(overlay(grid, fill), W).rimGaps).toEqual([]);
  });

  it("carries the background on, and a line that meets the rim out to the edge", () => {
    const grid = disc(W, "BG");
    const fp = circleFootprint(W, W, W);
    // The column nearest the top centre where the stamped circle stops short
    // of the true one, so the line meets the rim head on.
    const topOf = (x: number, rows: (unknown | null)[][]) => rows.findIndex((row) => !!row[x]);
    let col = -1;
    for (let x = W / 2 - 1; x >= 0 && col < 0; x--) {
      if (topOf(x, grid) > topOf(x, fp)) col = x;
    }
    expect(col).toBeGreaterThan(W / 4);
    expect(col).toBeGreaterThanOrEqual(0);
    const top = topOf(col, grid);
    // A vertical line of "L" running up through the background to its edge.
    for (let y = top; y < 36; y++) grid[y][col] = "L";
    const check = checkRound(grid, W);
    const fill = rimFill(grid, check.rimGaps);
    const filled = overlay(grid, fill);
    for (let y = topOf(col, fp); y < top; y++) expect(filled[y][col]).toBe("L");
    const colours = new Set(fill.flat().filter((c) => c != null));
    expect([...colours].sort()).toEqual(["BG", "L"]);
  });

  it("is the same every time", () => {
    const grid = disc(W);
    grid[20][3] = "B";
    const gaps = checkRound(grid, W).rimGaps;
    expect(rimFill(grid, gaps)).toEqual(rimFill(grid, [...gaps].reverse()));
  });

  it("leaves a gap alone when nothing is stitched to take a colour from", () => {
    const blank: PixelGrid = Array.from({ length: 10 }, () => Array(10).fill(null));
    const fill = rimFill(blank, [{ x: 5, y: 0 }]);
    expect(fill.flat().every((c) => c == null)).toBe(true);
  });
});

describe("looksRound", () => {
  it("recognises a round design", () => {
    expect(looksRound(disc(W))).toBe(true);
    expect(looksRound(disc(52))).toBe(true);
  });

  it("does not take a square, a blank canvas or a small circle for one", () => {
    expect(looksRound(Array.from({ length: W }, () => Array(W).fill("A")))).toBe(false);
    expect(looksRound(Array.from({ length: W }, () => Array(W).fill(null)))).toBe(false);
    const small = Array.from({ length: W }, () => Array<string | null>(W).fill(null));
    const d = disc(40);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) small[y + 16][x + 16] = d[y][x];
    expect(looksRound(small)).toBe(false);
  });

  it("does not take a long canvas for one", () => {
    const tall = disc(W).concat(Array.from({ length: 20 }, () => Array(W).fill(null)));
    expect(looksRound(tall)).toBe(false);
  });
});

describe("rimFillTarget", () => {
  it("is the bottom visible, unlocked layer", () => {
    expect(rimFillTarget([{ visible: true }, { visible: true }])).toBe(0);
    expect(rimFillTarget([{ visible: false }, { visible: true }])).toBe(1);
    expect(rimFillTarget([{ visible: true, locked: true }, { visible: true }])).toBe(1);
    expect(rimFillTarget([{ visible: true, locked: true }, { visible: false }])).toBe(-1);
  });
});
