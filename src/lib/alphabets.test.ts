import { describe, expect, it } from "vitest";
import { ALPHABETS } from "./alphabets";
import { enlarge, SIZES } from "./chart-art";

const CAPITALS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const SMALL_AND_DIGITS = [..."abcdefghijklmnopqrstuvwxyz0123456789.,!?'-&"];

describe.each(ALPHABETS)("the $name alphabet", (alphabet) => {
  it("has every row of a letter the same width, and nothing but stitches and canvas", () => {
    for (const [char, rows] of Object.entries(alphabet.glyphs)) {
      expect(rows.length, char).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row, char).toMatch(/^[.#]+$/);
        expect(row.length, char).toBe(rows[0].length);
      }
      expect(rows.some((r) => r.includes("#")), char).toBe(true);
    }
  });

  it("has all the capitals, standing on the line", () => {
    for (const char of CAPITALS) {
      expect(alphabet.glyphs[char], char).toBeDefined();
      expect(alphabet.glyphs[char].length, char).toBeGreaterThanOrEqual(alphabet.capHeight);
      expect(alphabet.glyphs[char][alphabet.capHeight - 1], char).toContain("#");
    }
  });

  it("draws no two characters alike", () => {
    const drawn = Object.values(alphabet.glyphs).map((g) => g.join("\n").replace(/(\n\.+)+$/, ""));
    expect(new Set(drawn).size).toBe(drawn.length);
  });
});

it("the small alphabet covers what people type", () => {
  const small = ALPHABETS.find((a) => a.id === "small")!;
  expect(SMALL_AND_DIGITS.filter((c) => !small.glyphs[c])).toEqual([]);
});

it("enlarges by whole numbers and never invents a color", () => {
  const grid = [["a", null], [null, "b"], ["a", "a"]];
  for (const size of SIZES) {
    const out = enlarge(grid, size, null);
    expect(out).toHaveLength(3 * size);
    expect(out.every((row) => row.length === 2 * size)).toBe(true);
    expect(out.flat().every((c) => c === null || c === "a" || c === "b")).toBe(true);
  }
  expect(() => enlarge(grid, 5, null)).toThrow();
});
