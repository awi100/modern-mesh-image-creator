import { describe, it, expect } from "vitest";
import {
  SHAPES,
  getShapeById,
  renderShape,
  toOutline,
  defaultShapeSize,
  shapeToGrid,
} from "./shapes";

const area = (px: boolean[][]) => px.reduce((n, r) => n + r.filter(Boolean).length, 0);
const rowFilled = (px: boolean[][], y: number) => px[y].some(Boolean);
const colFilled = (px: boolean[][], x: number) => px.some((r) => r[x]);

describe("renderShape", () => {
  it("returns exactly the requested dimensions", () => {
    for (const shape of SHAPES) {
      const px = renderShape(shape, 23, 17);
      expect(px.length, shape.id).toBe(17);
      expect(px[0].length, shape.id).toBe(23);
    }
  });

  // The whole point of generating from geometry: a 60-stitch circle must be
  // round, not a 10px circle with every edge pixel blown up into a 6x6 block.
  it("every shape spans its whole bounding box at a usable size", () => {
    for (const shape of SHAPES) {
      const px = renderShape(shape, 30, 30);
      expect(rowFilled(px, 0), `${shape.id} top row`).toBe(true);
      expect(rowFilled(px, 29), `${shape.id} bottom row`).toBe(true);
      expect(colFilled(px, 0), `${shape.id} left column`).toBe(true);
      expect(colFilled(px, 29), `${shape.id} right column`).toBe(true);
    }
  });

  // A triangle's apex, a star's points and a heart's tip are each a single
  // geometric point. Under a strict 50%-coverage rule their row comes back
  // empty and the shape renders looking cropped.
  it("does not clip single-point extremes", () => {
    const tri = renderShape(getShapeById("triangle-up")!, 30, 30);
    expect(rowFilled(tri, 0)).toBe(true);
    // ...and the apex really is narrow, not a rescued full row.
    expect(tri[0].filter(Boolean).length).toBeLessThan(5);
    expect(tri[29].filter(Boolean).length).toBe(30);
  });

  it("never returns an empty stamp, even at 1x1", () => {
    for (const shape of SHAPES) {
      for (const n of [1, 2, 3, 5]) {
        expect(area(renderShape(shape, n, n)), `${shape.id} @${n}`).toBeGreaterThan(0);
      }
    }
  });

  it("clamps zero and negative sizes to a single cell", () => {
    const px = renderShape(getShapeById("circle")!, 0, -4);
    expect(px.length).toBe(1);
    expect(px[0].length).toBe(1);
  });

  describe("circle", () => {
    const circle = getShapeById("circle")!;

    it("is round, not a square with chipped corners", () => {
      const px = renderShape(circle, 40, 40);
      // All four corners empty.
      expect(px[0][0]).toBe(false);
      expect(px[0][39]).toBe(false);
      expect(px[39][0]).toBe(false);
      expect(px[39][39]).toBe(false);
      // Middle row and column fully spanned.
      expect(px[20].filter(Boolean).length).toBe(40);
      expect(px.filter((r) => r[20]).length).toBe(40);
    });

    it("has an area close to pi*r^2", () => {
      const n = 60;
      const px = renderShape(circle, n, n);
      const expected = Math.PI * (n / 2) ** 2;
      expect(area(px)).toBeGreaterThan(expected * 0.95);
      expect(area(px)).toBeLessThan(expected * 1.05);
    });

    it("is symmetric about both axes", () => {
      const n = 32;
      const px = renderShape(circle, n, n);
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          expect(px[y][x], `h ${x},${y}`).toBe(px[y][n - 1 - x]);
          expect(px[y][x], `v ${x},${y}`).toBe(px[n - 1 - y][x]);
        }
      }
    });
  });

  describe("heart", () => {
    const heart = getShapeById("heart")!;

    // The implicit curve is not centred on the origin: y spans [-1, 1.236]
    // while x spans +/-1.139. Mapping the box as if it were symmetric flattens
    // the lobes off the top and leaves dead rows under the point.
    it("has a notch between the lobes and a point at the bottom", () => {
      const n = 40;
      const px = renderShape(heart, n, n);
      const mid = n / 2;
      expect(px[0][mid], "notch at top centre").toBe(false);
      expect(px[0].filter(Boolean).length, "two lobes on the top row").toBeGreaterThan(0);
      // Bottom row is a narrow point, not a flat edge.
      expect(px[n - 1].filter(Boolean).length).toBeGreaterThan(0);
      expect(px[n - 1].filter(Boolean).length).toBeLessThan(6);
    });

    it("is left-right symmetric", () => {
      const n = 30;
      const px = renderShape(heart, n, n);
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          expect(px[y][x], `${x},${y}`).toBe(px[y][n - 1 - x]);
        }
      }
    });
  });

  describe("star", () => {
    // Inscribed in the unit circle a 5-point star spans y in [-1, 0.809], so
    // without normalising it renders off-centre with a dead band beneath it.
    it("is centred in its box and left-right symmetric", () => {
      const n = 40;
      const px = renderShape(getShapeById("star")!, n, n);
      expect(rowFilled(px, 0)).toBe(true);
      expect(rowFilled(px, n - 1)).toBe(true);
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          expect(px[y][x], `${x},${y}`).toBe(px[y][n - 1 - x]);
        }
      }
    });

    it("has a single point at the top and a waist", () => {
      const px = renderShape(getShapeById("star")!, 40, 40);
      const widths = px.map((r) => r.filter(Boolean).length);
      // Widest row is the arms, well above the middle.
      const widest = widths.indexOf(Math.max(...widths));
      expect(widest).toBeLessThan(20);
      expect(widths[0]).toBeLessThan(widths[widest]);
    });
  });

  describe("flower", () => {
    // Petals must touch, not merge: too large a petal radius relative to the
    // spacing dissolves the gaps and the flower renders as a plain disc.
    it("has gaps between petals", () => {
      const px = renderShape(getShapeById("flower")!, 40, 40);
      const circle = renderShape(getShapeById("circle")!, 40, 40);
      expect(area(px)).toBeLessThan(area(circle) * 0.95);
    });
  });

  describe("moon", () => {
    it("is hollow on its right side", () => {
      const px = renderShape(getShapeById("moon")!, 40, 40);
      // Middle row: filled on the left, empty on the right.
      expect(px[20][2]).toBe(true);
      expect(px[20][38]).toBe(false);
    });
  });

  describe("square", () => {
    it("fills every cell", () => {
      const px = renderShape(getShapeById("square")!, 12, 9);
      expect(area(px)).toBe(12 * 9);
    });
  });
});

describe("toOutline", () => {
  it("turns a filled square into a one-cell frame", () => {
    const px = renderShape(getShapeById("square")!, 6, 6);
    const out = toOutline(px);
    expect(area(out)).toBe(6 * 6 - 4 * 4);
    expect(out[0].every(Boolean)).toBe(true);
    expect(out[2][2]).toBe(false);
  });

  it("keeps the outline strictly inside the filled shape", () => {
    for (const shape of SHAPES) {
      const px = renderShape(shape, 24, 24);
      const out = toOutline(px);
      for (let y = 0; y < 24; y++) {
        for (let x = 0; x < 24; x++) {
          if (out[y][x]) expect(px[y][x], `${shape.id} ${x},${y}`).toBe(true);
        }
      }
      expect(area(out), shape.id).toBeGreaterThan(0);
      expect(area(out), shape.id).toBeLessThanOrEqual(area(px));
    }
  });

  it("renders an outline directly through renderShape", () => {
    const direct = renderShape(getShapeById("circle")!, 20, 20, "outline");
    const viaFill = toOutline(renderShape(getShapeById("circle")!, 20, 20));
    expect(direct).toEqual(viaFill);
  });
});

describe("defaultShapeSize", () => {
  // Shapes used to arrive at a flat 20 stitches whatever the canvas was, so on
  // a 112x112 design every shape landed as a stamp in the corner.
  it("scales with the canvas instead of being a fixed 20", () => {
    const circle = getShapeById("circle")!;
    const small = defaultShapeSize(circle, 40, 40);
    const large = defaultShapeSize(circle, 200, 200);
    expect(small.width).toBe(24);
    expect(large.width).toBe(120);
    expect(large.width).toBeGreaterThan(small.width);
  });

  it("respects the shape's aspect ratio", () => {
    const { width, height } = defaultShapeSize(getShapeById("oval")!, 100, 100);
    expect(width / height).toBeCloseTo(1.6, 1);
  });

  it("never returns something larger than the canvas", () => {
    for (const shape of SHAPES) {
      for (const [gw, gh] of [[10, 10], [200, 12], [12, 200], [3, 3]] as const) {
        const { width, height } = defaultShapeSize(shape, gw, gh);
        expect(width, `${shape.id} ${gw}x${gh} w`).toBeLessThanOrEqual(Math.max(gw, 3));
        expect(height, `${shape.id} ${gw}x${gh} h`).toBeLessThanOrEqual(Math.max(gh, 3));
        expect(width).toBeGreaterThanOrEqual(3);
        expect(height).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("survives a degenerate canvas", () => {
    const { width, height } = defaultShapeSize(getShapeById("circle")!, 0, 0);
    expect(width).toBeGreaterThanOrEqual(3);
    expect(height).toBeGreaterThanOrEqual(3);
  });
});

describe("shapeToGrid", () => {
  it("maps filled cells to the DMC number and the rest to null", () => {
    expect(shapeToGrid([[true, false], [false, true]], "310")).toEqual([
      ["310", null],
      [null, "310"],
    ]);
  });
});

describe("SHAPES", () => {
  it("has unique ids and resolvable lookups", () => {
    const ids = SHAPES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(getShapeById(id)?.id).toBe(id);
    expect(getShapeById("nope")).toBeUndefined();
  });
});
