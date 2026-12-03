import { describe, it, expect } from "vitest";
import { textBlockLayout, addBorder, renderTextToPixels, RenderedText } from "./text-renderer";

// The rasterisation itself needs a real canvas, which this suite does not have
// (no jsdom, no `canvas` package). What IS testable is the geometry, and the
// geometry is where the bug was: each glyph used to be scaled so its OWN
// bounding box matched the requested height, then re-centred in the line. These
// tests pin down that neither can come back.

/** Arial-ish: cap height is ~0.716 em, so ~286px at the 400px measure size. */
const ARIAL_CAP = 286;
/** A very different font, to show the layout adapts to the metric. */
const CONDENSED_CAP = 200;

describe("textBlockLayout", () => {
  it("picks a font size that makes a capital exactly the requested height", () => {
    const { fontSize } = textBlockLayout(20, ARIAL_CAP, 1);
    // fontSize * (cap / MEASURE_SIZE) === requested cap height.
    expect((fontSize * ARIAL_CAP) / 400).toBeCloseTo(20, 6);
  });

  it("adapts the font size to the font's own cap height", () => {
    const a = textBlockLayout(20, ARIAL_CAP, 1).fontSize;
    const b = textBlockLayout(20, CONDENSED_CAP, 1).fontSize;
    // A font with a shorter cap needs a BIGGER font size for the same cap height.
    expect(b).toBeGreaterThan(a);
    expect((b * CONDENSED_CAP) / 400).toBeCloseTo(20, 6);
  });

  it("does not depend on which characters were typed", () => {
    // THE bug: the size used to come from each glyph's own bounding box, so an
    // "e" was blown up to the height of an "H" and a full stop became a square.
    // Nothing in this signature can see the text at all, which is the point.
    const base = textBlockLayout(24, ARIAL_CAP, 1);
    expect(textBlockLayout(24, ARIAL_CAP, 1)).toEqual(base);
  });

  it("scales linearly with the requested height", () => {
    const small = textBlockLayout(10, ARIAL_CAP, 1);
    const big = textBlockLayout(40, ARIAL_CAP, 1);
    expect(big.fontSize / small.fontSize).toBeCloseTo(4, 6);
  });

  it("puts every line on the same shared rhythm", () => {
    const { baselines, lineHeight } = textBlockLayout(20, ARIAL_CAP, 3);
    expect(baselines).toHaveLength(3);
    expect(baselines[1] - baselines[0]).toBeCloseTo(lineHeight, 6);
    expect(baselines[2] - baselines[1]).toBeCloseTo(lineHeight, 6);
  });

  it("leaves room above the first baseline for ascenders", () => {
    // If the baseline sat at the very top, every ascender would be clipped.
    const { baselines, padY } = textBlockLayout(20, ARIAL_CAP, 1);
    expect(baselines[0]).toBeGreaterThanOrEqual(padY + 20);
  });

  it("gives descenders room below the last baseline", () => {
    const h = 20;
    const { baselines, lineHeight, padY } = textBlockLayout(h, ARIAL_CAP, 2);
    const canvasHeight = Math.ceil(lineHeight * 2) + padY * 2;
    const belowLast = canvasHeight - baselines[1];
    // A descender runs to roughly 0.22 of the cap height below the baseline.
    expect(belowLast).toBeGreaterThan(h * 0.22);
  });

  it("spaces letters in proportion to the text size", () => {
    // Spacing in tenths of cap height: the same setting must look the same at
    // 10 stitches and at 40.
    expect(textBlockLayout(10, ARIAL_CAP, 1, 10).spacingPx).toBeCloseTo(10, 6);
    expect(textBlockLayout(40, ARIAL_CAP, 1, 10).spacingPx).toBeCloseTo(40, 6);
  });

  it("defaults to no extra spacing", () => {
    expect(textBlockLayout(20, ARIAL_CAP, 1).spacingPx).toBe(0);
  });

  it("supports negative (tightened) spacing", () => {
    expect(textBlockLayout(20, ARIAL_CAP, 1, -2).spacingPx).toBeCloseTo(-4, 6);
  });

  it("keeps a usable margin even at tiny sizes", () => {
    const { padX, padY } = textBlockLayout(2, ARIAL_CAP, 1);
    expect(padX).toBeGreaterThanOrEqual(4);
    expect(padY).toBeGreaterThanOrEqual(4);
  });

  it("returns no baselines for no lines", () => {
    expect(textBlockLayout(20, ARIAL_CAP, 0).baselines).toEqual([]);
  });
});

describe("renderTextToPixels", () => {
  // Without a DOM it cannot rasterise; it must say so rather than throw.
  it("returns an empty result instead of throwing with no canvas", () => {
    expect(renderTextToPixels(
      { text: "Hello", fontFamily: "Arial", heightInStitches: 20 },
      "310",
    )).toEqual({ pixels: [], width: 0, height: 0 });
  });

  it("returns nothing for blank text", () => {
    expect(renderTextToPixels(
      { text: "   ", fontFamily: "Arial", heightInStitches: 20 },
      "310",
    )).toEqual({ pixels: [], width: 0, height: 0 });
  });

  it("returns nothing for a non-positive height", () => {
    expect(renderTextToPixels(
      { text: "Hi", fontFamily: "Arial", heightInStitches: 0 },
      "310",
    )).toEqual({ pixels: [], width: 0, height: 0 });
  });
});

describe("addBorder", () => {
  const text: RenderedText = {
    pixels: [
      ["310", null],
      [null, "310"],
    ],
    width: 2,
    height: 2,
  };

  it("passes the text through when the border is off", () => {
    expect(addBorder(text, { enabled: false, width: 2, padding: 1 }, "310")).toEqual(text);
  });

  it("grows the grid by the border and the padding on every side", () => {
    const out = addBorder(text, { enabled: true, width: 2, padding: 3 }, "310");
    expect(out.width).toBe(2 + (2 + 3) * 2);
    expect(out.height).toBe(2 + (2 + 3) * 2);
    expect(out.pixels).toHaveLength(out.height);
    expect(out.pixels.every((r) => r.length === out.width)).toBe(true);
  });

  it("draws the frame in its own colour and leaves the padding empty", () => {
    const out = addBorder(text, { enabled: true, width: 1, padding: 2 }, "310", "909");
    expect(out.pixels[0][0]).toBe("909");
    expect(out.pixels[out.height - 1][out.width - 1]).toBe("909");
    // Just inside the frame is padding, which must stay clear.
    expect(out.pixels[1][1]).toBeNull();
  });

  it("defaults the frame to the text colour", () => {
    const out = addBorder(text, { enabled: true, width: 1, padding: 0 }, "310");
    expect(out.pixels[0][0]).toBe("310");
  });

  it("keeps the text itself intact and correctly offset", () => {
    const out = addBorder(text, { enabled: true, width: 1, padding: 1 }, "310", "909");
    expect(out.pixels[2][2]).toBe("310");
    expect(out.pixels[3][3]).toBe("310");
    expect(out.pixels[2][3]).toBeNull();
  });

  it("passes an empty render through untouched", () => {
    const empty: RenderedText = { pixels: [], width: 0, height: 0 };
    expect(addBorder(empty, { enabled: true, width: 2, padding: 2 }, "310")).toEqual(empty);
  });
});
