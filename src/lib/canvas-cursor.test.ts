import { describe, expect, it } from "vitest";
import { describeSquare, moveSquare, panToShow, threadAt } from "./canvas-cursor";
import type { Layer } from "./store";

const layer = (grid: (string | null)[][], visible = true) => ({ grid, visible }) as unknown as Layer;

describe("moving the keyboard's square", () => {
  it("steps one square, ten with Page keys, and along the row with Home and End", () => {
    expect(moveSquare({ x: 5, y: 5 }, "ArrowRight", 20, 30)).toEqual({ x: 6, y: 5 });
    expect(moveSquare({ x: 5, y: 5 }, "PageDown", 20, 30)).toEqual({ x: 5, y: 15 });
    expect(moveSquare({ x: 5, y: 5 }, "Home", 20, 30)).toEqual({ x: 0, y: 5 });
    expect(moveSquare({ x: 5, y: 5 }, "End", 20, 30)).toEqual({ x: 19, y: 5 });
  });

  it("stops at every edge", () => {
    expect(moveSquare({ x: 0, y: 0 }, "ArrowLeft", 20, 30)).toEqual({ x: 0, y: 0 });
    expect(moveSquare({ x: 0, y: 3 }, "PageUp", 20, 30)).toEqual({ x: 0, y: 0 });
    expect(moveSquare({ x: 19, y: 29 }, "ArrowDown", 20, 30)).toEqual({ x: 19, y: 29 });
  });

  it("leaves other keys alone", () => {
    expect(moveSquare({ x: 5, y: 5 }, "a", 20, 30)).toBeNull();
  });
});

describe("keeping it in view", () => {
  const grid = { width: 100, height: 100 };
  const clear = { left: -200, right: 200, top: -150, bottom: 150 };

  it("does not move a canvas whose square is already in the clear", () => {
    expect(panToShow({ x: 50, y: 50 }, { x: 0, y: 0 }, grid, 20, clear)).toEqual({ x: 0, y: 0 });
  });

  it("slides just far enough, on each side", () => {
    // Square 99 runs from 980 to 1000 right of the middle.
    expect(panToShow({ x: 99, y: 50 }, { x: 0, y: 0 }, grid, 20, clear)).toEqual({ x: -800, y: 0 });
    expect(panToShow({ x: 0, y: 0 }, { x: 0, y: 0 }, grid, 20, clear)).toEqual({ x: 800, y: 850 });
  });
});

describe("saying what is there", () => {
  const layers = [layer([["321", null]]), layer([[null, "310"]], false)];

  it("reads through the visible layers, from the top", () => {
    expect(threadAt([layer([["321"]]), layer([["310"]])], { x: 0, y: 0 })).toBe("310");
    expect(threadAt(layers, { x: 1, y: 0 })).toBeNull();
  });

  it("counts from 1 and names the thread", () => {
    expect(describeSquare(layers, { x: 0, y: 0 })).toMatch(/^Row 1, column 1\. 321 \w/);
    expect(describeSquare(layers, { x: 1, y: 0 })).toBe("Row 1, column 2. No stitch");
  });
});
