import { describe, it, expect } from "vitest";
import { processImageToGrid } from "./color-utils";
import {
  applyColorSwaps,
  centredPosition,
  clampPosition,
  fitImageSize,
  imageLayerPixels,
  MIN_IMAGE_SCALE,
  renderImageAtSize,
  resizeAboutCentre,
  scaledImageSize,
  stampOnCanvas,
  stepImageScale,
  type ImagePixels,
} from "./image-layer";
import { getDmcColorByNumber, type DmcColor } from "./dmc-pearl-cotton";

/** A synthetic photo: colour blocks, a white band, a transparent corner and a gradient. */
function photo(width: number, height: number): ImagePixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let r: number, g: number, b: number, a = 255;
      if (x < width / 3) [r, g, b] = [200, 30, 40];
      else if (x < (2 * width) / 3) [r, g, b] = [20, 60, 180];
      else [r, g, b] = [Math.round((255 * y) / height), 160, 60];
      if (y > height * 0.45 && y < height * 0.55) [r, g, b] = [255, 255, 255];
      if (x < width * 0.1 && y < height * 0.1) a = 0;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
    }
  }
  return { data, width, height };
}

const palette = (...nums: string[]) => nums.map((n) => getDmcColorByNumber(n)).filter((c): c is DmcColor => !!c);

describe("fitImageSize", () => {
  it("fills the width of the canvas for a wide image and the height for a tall one", () => {
    expect(fitImageSize(200, 100, 112, 112)).toEqual({ width: 112, height: 56 });
    expect(fitImageSize(100, 300, 90, 120)).toEqual({ width: 40, height: 120 });
  });

  it("is the whole canvas when the proportions match", () => {
    expect(fitImageSize(300, 200, 90, 60)).toEqual({ width: 90, height: 60 });
  });

  it("is zero for a degenerate image or canvas rather than NaN", () => {
    expect(fitImageSize(0, 100, 50, 50)).toEqual({ width: 0, height: 0 });
    expect(fitImageSize(100, 100, 0, 50)).toEqual({ width: 0, height: 0 });
  });
});

describe("renderImageAtSize", () => {
  it("at the fit size reproduces the import preview stitch for stitch", () => {
    // The point of fixing the palette: what lands on the canvas at the
    // starting size is exactly what the dialog showed.
    const img = photo(150, 90);
    const canvasW = 60, canvasH = 50;
    const { grid: preview, usedColors } = processImageToGrid(img as ImageData, canvasW, canvasH, 6, undefined, true);
    const fit = fitImageSize(img.width, img.height, canvasW, canvasH);
    const offX = Math.floor((canvasW - fit.width) / 2);
    const offY = Math.floor((canvasH - fit.height) / 2);

    const rendered = renderImageAtSize(img, fit.width, fit.height, usedColors, true);
    const previewRegion = preview.slice(offY, offY + fit.height).map((row) => row.slice(offX, offX + fit.width));
    expect(rendered).toEqual(previewRegion);
    // And the letterbox outside that region really is empty, so nothing was lost.
    expect(stampOnCanvas(rendered, offX, offY, canvasW, canvasH)).toEqual(preview);
  });

  it("uses only the given threads at every size", () => {
    const img = photo(120, 120);
    const threads = palette("321", "796", "704");
    const allowed = new Set(threads.map((c) => c.dmcNumber));
    for (const size of [5, 17, 40, 120]) {
      const g = renderImageAtSize(img, size, size, threads, false);
      expect(g).toHaveLength(size);
      for (const row of g) {
        expect(row).toHaveLength(size);
        for (const cell of row) if (cell) expect(allowed.has(cell)).toBe(true);
      }
    }
  });

  it("gives the same answer every time, unlike re-running the converter", () => {
    const img = photo(80, 60);
    const threads = palette("321", "796", "704", "BLANC");
    expect(renderImageAtSize(img, 23, 17, threads, false)).toEqual(renderImageAtSize(img, 23, 17, threads, false));
  });

  it("leaves transparent pixels empty, and white ones only when asked", () => {
    const img = photo(100, 100);
    const threads = palette("321", "796", "704", "BLANC");
    const keepWhite = renderImageAtSize(img, 20, 20, threads, false);
    const dropWhite = renderImageAtSize(img, 20, 20, threads, true);
    expect(keepWhite[0][0]).toBeNull(); // transparent corner
    expect(keepWhite[10][10]).toBe("BLANC"); // the white band
    expect(dropWhite[10][10]).toBeNull();
  });

  it("returns an empty grid of the right size, not a crash, when no thread survived", () => {
    // An all-white photo with "treat white as empty" detects no colours.
    const g = renderImageAtSize(photo(10, 10), 4, 3, [], false);
    expect(g).toEqual([[null, null, null, null], [null, null, null, null], [null, null, null, null]]);
  });
});

describe("stepImageScale", () => {
  it("moves in 5% steps and lands on round numbers", () => {
    expect(stepImageScale(1, -1)).toBe(0.95);
    let s = 1;
    for (let i = 0; i < 10; i++) s = stepImageScale(s, -1);
    expect(s).toBe(0.5);
  });

  it("never goes past the fit size or below the minimum", () => {
    expect(stepImageScale(1, 1)).toBe(1);
    let s = 1;
    for (let i = 0; i < 100; i++) s = stepImageScale(s, -1);
    expect(s).toBe(MIN_IMAGE_SCALE);
    expect(stepImageScale(MIN_IMAGE_SCALE, 1)).toBe(0.1);
  });
});

describe("scaledImageSize", () => {
  it("keeps the proportions and never shrinks a side to nothing", () => {
    expect(scaledImageSize({ width: 112, height: 56 }, 0.5)).toEqual({ width: 56, height: 28 });
    expect(scaledImageSize({ width: 112, height: 8 }, 0.05)).toEqual({ width: 6, height: 1 });
  });

  it("never exceeds the fit size", () => {
    expect(scaledImageSize({ width: 40, height: 30 }, 3)).toEqual({ width: 40, height: 30 });
  });
});

describe("placement", () => {
  it("starts centred on the canvas", () => {
    expect(centredPosition({ width: 40, height: 20 }, 100, 60)).toEqual({ x: 30, y: 20 });
  });

  it("resizes about the image's own centre", () => {
    // 40x40 at (30,30): centre (50,50). Halved to 20x20 it should sit at (40,40).
    expect(resizeAboutCentre({ x: 30, y: 30 }, { width: 40, height: 40 }, { width: 20, height: 20 }, 100, 100)).toEqual({ x: 40, y: 40 });
  });

  it("is pulled back inside the canvas when growing pushes an edge off", () => {
    // Tucked in the bottom-right corner, then enlarged.
    expect(resizeAboutCentre({ x: 80, y: 80 }, { width: 20, height: 20 }, { width: 60, height: 60 }, 100, 100)).toEqual({ x: 40, y: 40 });
  });

  it("clamps a click that would hang the image off the canvas", () => {
    expect(clampPosition({ x: 95, y: -4 }, { width: 20, height: 10 }, 100, 50)).toEqual({ x: 80, y: 0 });
  });
});

describe("stampOnCanvas", () => {
  it("produces a canvas-sized layer with the image at its position", () => {
    const out = stampOnCanvas([["A", null], ["B", "C"]], 1, 2, 4, 4);
    expect(out).toEqual([
      [null, null, null, null],
      [null, null, null, null],
      [null, "A", null, null],
      [null, "B", "C", null],
    ]);
  });

  it("drops whatever falls outside the canvas", () => {
    const out = stampOnCanvas([["A", "B"], ["C", "D"]], 3, -1, 4, 2);
    expect(out).toEqual([
      [null, null, null, "C"],
      [null, null, null, null],
    ]);
  });
});

describe("applyColorSwaps", () => {
  it("swaps the threads chosen in the dialog and leaves the rest", () => {
    expect(applyColorSwaps([["321", "796", null]], new Map([["321", "815"]]))).toEqual([["815", "796", null]]);
  });
});

describe("imageLayerPixels", () => {
  // A 9x9 white-on-blue picture with one slightly different blue in the middle.
  const palette = ["310", "312", "322"].map((n) => getDmcColorByNumber(n)!);
  const rgb = (n: number) => palette[n].rgb;
  const data = new Uint8ClampedArray(9 * 9 * 4);
  for (let i = 0; i < 81; i++) {
    const { r, g, b } = rgb(i === 40 ? 2 : 1);
    data.set([r, g, b, 255], i * 4);
  }
  const source = { image: { data, width: 9, height: 9 }, palette, swaps: new Map([["312", "310"]]), treatWhiteAsEmpty: false };

  it("tidies strays before the swaps, as the preview does", () => {
    expect(imageLayerPixels(source, 9, 9)[4][4]).toBe("322");
    // After the swap 322 stands alone on black and would look deliberate.
    expect(imageLayerPixels({ ...source, tidy: "strong" }, 9, 9)[4][4]).toBe("310");
  });
});
