import { describe, expect, it } from "vitest";
import { FULL_CROP, cropRatio, dragCrop, fitCrop, hasRatio, type Corner, type Crop } from "./photo-crop";

/** Width over height of the part of the photo a crop takes, in real pixels. */
const shape = (c: Crop, imageAspect: number) => (c.width * imageAspect) / c.height;
const inside = (c: Crop) => {
  expect(c.x).toBeGreaterThanOrEqual(-1e-9);
  expect(c.y).toBeGreaterThanOrEqual(-1e-9);
  expect(c.x + c.width).toBeLessThanOrEqual(1 + 1e-9);
  expect(c.y + c.height).toBeLessThanOrEqual(1 + 1e-9);
};

describe("fitCrop", () => {
  it.each([
    [3 / 4, 1],
    [4 / 3, 1],
    [16 / 9, 6 / 8],
    [1, 8 / 6],
    [2 / 3, 2 / 3],
  ])("a photo of %f takes the shape of a canvas of %f", (image, canvas) => {
    const c = fitCrop(cropRatio(image, canvas));
    inside(c);
    expect(shape(c, image)).toBeCloseTo(canvas, 6);
    expect(Math.max(c.width, c.height)).toBeCloseTo(1, 9);
    expect(c.x).toBeCloseTo((1 - c.width) / 2, 9);
  });
});

describe("dragCrop", () => {
  it("stops a move at the edge of the photo without changing its size", () => {
    const c = dragCrop({ x: 0.5, y: 0.5, width: 0.4, height: 0.3 }, "move", 9, -9, null);
    expect(c).toEqual({ x: 0.6, y: 0, width: 0.4, height: 0.3 });
  });

  it.each(["nw", "ne", "sw", "se"] as Corner[])("%s holds the opposite corner and the shape, however far it goes", (corner) => {
    const image = 3 / 4;
    const ratio = cropRatio(image, 1);
    const start = dragCrop(fitCrop(ratio), corner, corner.includes("w") ? 0.4 : -0.4, corner.includes("n") ? 0.3 : -0.3, ratio);
    const fixed = (c: Crop) => [corner.includes("w") ? c.x + c.width : c.x, corner.includes("n") ? c.y + c.height : c.y];
    for (const [dx, dy] of [[0.1, 0.05], [-0.2, 0.1], [5, 5], [-5, -5], [5, -5], [0, 0]]) {
      const c = dragCrop(start, corner, dx, dy, ratio);
      inside(c);
      expect(shape(c, image)).toBeCloseTo(1, 6);
      expect(fixed(c)[0]).toBeCloseTo(fixed(start)[0], 9);
      expect(fixed(c)[1]).toBeCloseTo(fixed(start)[1], 9);
      expect(Math.min(c.width, c.height)).toBeGreaterThan(0.09);
    }
  });

  it("moves each side on its own when the shape is free", () => {
    const c = dragCrop(FULL_CROP, "se", -0.5, -0.25, null);
    expect(c).toEqual({ x: 0, y: 0, width: 0.5, height: 0.75 });
    expect(hasRatio(c, 1)).toBe(false);
  });
});
