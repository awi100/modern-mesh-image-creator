import { describe, expect, it } from "vitest";
import { ALPHABETS } from "./alphabets";
import { SIZES } from "./chart-art";
import { FRAMES, MONOGRAM_LAYOUTS, colorParts, getAlphabet, letterText, monogram, monogramSizes, type PartGrid } from "./monogram";

const small = getAlphabet("small");
const serif = getAlphabet("serif");
const even = (parts: PartGrid) => parts.every((row) => row.length === parts[0].length);

/** The box the stitches of one part fill. */
function extent(parts: PartGrid, part: string) {
  const cells = parts.flatMap((row, y) => row.flatMap((p, x) => (p === part ? [{ x, y }] : [])));
  const xs = cells.map((c) => c.x), ys = cells.map((c) => c.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

describe("letterText", () => {
  it("leaves one bare column between letters, and more when asked", () => {
    const width = (extraSpacing: number) => letterText({ text: "HH", alphabet: small, size: 1, extraSpacing }).parts[0].length;
    expect(width(0)).toBe(2 * small.glyphs.H[0].length + 1);
    expect(width(3)).toBe(width(0) + 3);
  });

  it("centers short lines under long ones", () => {
    const { parts } = letterText({ text: "HHH\nH", alphabet: small, size: 1 });
    const last = parts[parts.length - 1].map((p, x) => (p ? x : -1)).filter((x) => x >= 0);
    expect(last[0]).toBe(parts[0].length - 1 - last[last.length - 1]);
  });

  it("uses the capital where there is no small letter, and drops an accent it can't stitch", () => {
    expect(letterText({ text: "h", alphabet: serif, size: 1 }).parts).toEqual(letterText({ text: "H", alphabet: serif, size: 1 }).parts);
    const zoe = letterText({ text: "Zoë", alphabet: small, size: 1 });
    expect(zoe.accents).toEqual(["ë"]);
    expect(zoe.missing).toEqual([]);
    expect(zoe.parts).toEqual(letterText({ text: "Zoe", alphabet: small, size: 1 }).parts);
  });

  it("names what it left out, and stitches a phone's quote marks", () => {
    expect(letterText({ text: "A字👍", alphabet: small, size: 1 }).missing).toEqual(["字", "👍"]);
    expect(letterText({ text: "it\u2019s", alphabet: small, size: 1 }).missing).toEqual([]);
  });

  it("is empty for nothing", () => {
    for (const text of ["", "  \n ", "字"]) expect(letterText({ text, alphabet: small, size: 1 }).parts).toEqual([]);
  });

  it("grows by exactly the size", () => {
    const at = (size: number) => letterText({ text: "Mesh, 12!", alphabet: small, size }).parts;
    for (const size of SIZES) {
      expect(at(size)[0].length).toBe(at(1)[0].length * size);
      expect(at(size).length).toBe(at(1).length * size);
      expect(even(at(size))).toBe(true);
    }
  });
});

describe("monogram", () => {
  const every = ALPHABETS.flatMap((alphabet) =>
    MONOGRAM_LAYOUTS.flatMap((layout) =>
      FRAMES.flatMap((frame) => monogramSizes(layout.id).slice(0, 3).map((size) => ({ alphabet, layout, frame, size })))),
  );

  it("keeps every letter, inside its frame and in the middle of it", () => {
    for (const { alphabet, layout, frame, size } of every) {
      const letters = ["W", "J", "I"].slice(0, layout.initials.length);
      const bare = monogram({ layout: layout.id, letters, alphabet, size, frame: "none" }).parts;
      const { parts } = monogram({ layout: layout.id, letters, alphabet, size, frame: frame.id });
      const name = `${alphabet.id} ${layout.id} ${frame.id} ${size}`;
      expect(even(parts), name).toBe(true);
      const count = (g: PartGrid) => g.flat().filter((p) => p === "letters").length;
      expect(count(parts), name).toBe(count(bare));
      if (frame.id === "none") continue;

      const inner = extent(parts, "letters");
      expect(inner.left + inner.right, name).toBe(parts[0].length - 1);
      expect(inner.top + inner.bottom, name).toBe(parts.length - 1);
      // No stitch of the frame touches a letter.
      parts.forEach((row, y) => row.forEach((p, x) => {
        if (p !== "letters") return;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const next = parts[y + dy]?.[x + dx];
          if (next && next !== "letters") expect.fail(`${name}: ${next} touches a letter at ${x},${y}`);
        }
      }));
      // Mirrored left to right.
      parts.forEach((row) => row.forEach((p, x) => {
        if (p && p !== "letters" && row[row.length - 1 - x] !== p) expect.fail(`${name}: frame not mirrored at ${x}`);
      }));
    }
  });

  it("puts the larger surname in the middle of the traditional one", () => {
    const [first, last, middle] = MONOGRAM_LAYOUTS.find((l) => l.id === "traditional")!.initials.map((i) => i.role);
    expect([first, last, middle]).toEqual(["first", "last", "middle"]);
    const { parts } = monogram({ layout: "traditional", letters: ["H", "H", "H"], alphabet: serif, size: 1, frame: "none" });
    expect(parts.length).toBe(serif.capHeight * 2);
    const heightAt = (x: number) => parts.filter((row) => row[x]).length;
    expect(heightAt(2)).toBeLessThanOrEqual(serif.capHeight);
    expect(parts[0][0]).toBeNull();
  });

  it("closes up when an initial is left out, and draws no frame around nothing", () => {
    expect(monogram({ layout: "three", letters: ["A", "", "B"], alphabet: serif, size: 1, frame: "none" }).parts)
      .toEqual(monogram({ layout: "two", letters: ["A", "B"], alphabet: serif, size: 1, frame: "none" }).parts);
    expect(monogram({ layout: "single", letters: [""], alphabet: serif, size: 1, frame: "circle" }).parts).toEqual([]);
  });

  it("colors each part with its own thread", () => {
    const { parts } = monogram({ layout: "single", letters: ["A"], alphabet: serif, size: 1, frame: "wreath" });
    const grid = colorParts(parts, { letters: "310", frame: "367", accent: "321" });
    expect(new Set(grid.flat())).toEqual(new Set([null, "310", "367", "321"]));
  });
});
