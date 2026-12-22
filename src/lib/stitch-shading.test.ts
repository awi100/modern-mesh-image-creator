import { describe, it, expect } from "vitest";
import {
  BASE_STITCH,
  calibratedTint,
  creviceSprite,
  hexToRgb,
  MESH_THREAD,
  meshTile,
  shadeStitch,
  solidAreaColour,
  stitchVariants,
  tintStitch,
  variantFor,
  type Rgb,
} from "./stitch-shading";
import { DMC_PEARL_COTTON } from "./dmc-pearl-cotton";

const CELL = 16;
const variants = stitchVariants(6, 7).map((v) => shadeStitch(CELL, v));

/** CIELAB from sRGB, D65. */
function lab({ r, g, b }: Rgb) {
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const R = f(r), G = f(g), B = f(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const k = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return { l: 116 * k(Y) - 16, a: 500 * (k(X) - k(Y)), b: 200 * (k(Y) - k(Z)) };
}
const deltaE = (p: Rgb, q: Rgb) => {
  const a = lab(p), b = lab(q);
  return Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);
};
/** The colour a solid area of this thread reads as in the preview. */
const areaOf = (hex: string) => {
  const rgb = hexToRgb(hex);
  return solidAreaColour(CELL, variants, calibratedTint(CELL, variants, rgb), rgb);
};

describe("a stitch", () => {
  const s = shadeStitch(CELL);
  const at = (x: number, y: number) => {
    // (x, y) in cells relative to the stitch's cell centre.
    const px = Math.floor(s.size / 2 + x * CELL);
    const py = Math.floor(s.size / 2 + y * CELL);
    return s.alpha[py * s.size + px];
  };

  it("covers its own cell's centre", () => {
    expect(at(0, 0)).toBe(1);
  });

  it("slants from bottom-left to top-right, like every tent stitch on the front", () => {
    expect(at(0.45, -0.45)).toBeGreaterThan(0.5);
    expect(at(-0.45, 0.45)).toBeGreaterThan(0.5);
    expect(at(0.45, 0.45)).toBe(0);
    expect(at(-0.45, -0.45)).toBe(0);
  });

  it("never reaches the centre of the cell beside, above or below it", () => {
    // Each charted stitch is drawn in its own colour, so a stitch that covered
    // a neighbour's centre would change what that neighbour looks like.
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(at(x * 0.9, y * 0.9)).toBe(0);
  });

  it("is the same every time it is drawn", () => {
    const again = shadeStitch(CELL);
    expect(Array.from(again.shade)).toEqual(Array.from(s.shade));
    expect(Array.from(again.alpha)).toEqual(Array.from(s.alpha));
  });

  it("averages to exactly its brightness, so lighting never shifts the colour on its own", () => {
    let sum = 0, area = 0;
    for (let i = 0; i < s.alpha.length; i++) {
      sum += s.shade[i] * s.alpha[i];
      area += s.alpha[i];
    }
    expect(sum / area).toBeCloseTo(BASE_STITCH.brightness, 5);
  });

  it("shows light and shade: the plies are visible", () => {
    const lit = s.shade.filter((_, i) => s.alpha[i] > 0.99);
    expect(Math.max(...lit) - Math.min(...lit)).toBeGreaterThan(0.4);
  });
});

describe("variation between stitches", () => {
  it("is fixed by position, so a download matches what was on screen", () => {
    expect(variantFor(12, 40, 6)).toBe(variantFor(12, 40, 6));
    expect(stitchVariants(6, 7)).toEqual(stitchVariants(6, 7));
  });

  it("uses every variant across a design", () => {
    const seen = new Set<number>();
    for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) seen.add(variantFor(c, r, 6));
    expect(seen.size).toBe(6);
  });

  it("stays small", () => {
    for (const v of stitchVariants(50, 3)) {
      expect(Math.abs(v.brightness - 1)).toBeLessThanOrEqual(0.035);
      expect(Math.abs(v.tilt)).toBeLessThanOrEqual(0.04);
    }
  });
});

describe("colour of a stitched area", () => {
  it("reads as the thread's own colour for most of the palette", () => {
    const errors = DMC_PEARL_COTTON.map((c) => deltaE(areaOf(c.hex), hexToRgb(c.hex))).sort((a, b) => a - b);
    const median = errors[Math.floor(errors.length / 2)];
    const p90 = errors[Math.floor(errors.length * 0.9)];
    // Measured 0.8 and 8.1 at 16px when this was written. The tail is threads
    // already at the edge of what a screen can show — 608, 307, the whites —
    // which cannot carry shadows and still average as bright. They read a
    // little darker, as a photograph of them does.
    expect(median).toBeLessThan(1.5);
    expect(p90).toBeLessThan(9);
    expect(errors[errors.length - 1]).toBeLessThan(14);
  });

  it("keeps the hue of the threads used in the Le Creuset designs", () => {
    for (const hex of ["#F85B20", "#CF4010", "#814952", "#DC7C86", "#E31D42", "#79263B", "#5078B0", "#B8D0F0"]) {
      const got = lab(areaOf(hex));
      const want = lab(hexToRgb(hex));
      const hue = (p: { a: number; b: number }) => Math.atan2(p.b, p.a);
      let d = Math.abs(hue(got) - hue(want));
      if (d > Math.PI) d = 2 * Math.PI - d;
      expect(d).toBeLessThan(0.1); // under 6 degrees
    }
  });

  it("keeps a vivid yellow vivid instead of turning it cream", () => {
    const got = lab(areaOf("#F7E718")); // 307
    expect(Math.hypot(got.a, got.b)).toBeGreaterThan(75); // the thread is 88
  });

  it("keeps a pale tint tinted instead of turning it grey", () => {
    const got = lab(areaOf("#EDFED9")); // 10
    expect(Math.hypot(got.a, got.b)).toBeGreaterThan(14); // the thread is 20
  });

  it("does not render black as a flat lozenge", () => {
    const px = tintStitch(variants[0], hexToRgb("#000000"));
    let lo = 255, hi = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 250) continue;
      lo = Math.min(lo, px[i]);
      hi = Math.max(hi, px[i]);
    }
    expect(hi - lo).toBeGreaterThan(20);
  });

  it("keeps two threads of one design apart, so a one-stitch line of lettering stays readable", () => {
    // 315 lettering on 3688, from Le Creuset Canvas #2.
    expect(deltaE(areaOf("#814952"), areaOf("#DC7C86"))).toBeGreaterThan(25);
  });
});

describe("the shadow under stitches", () => {
  it("is the thread's own colour, darker", () => {
    const px = creviceSprite(CELL, hexToRgb("#E31D42"));
    const mid = (CELL * 2 * CELL + CELL) * 4; // centre of the sprite
    expect(px[mid + 3]).toBe(255);
    expect(px[mid]).toBeGreaterThan(px[mid + 1]);
    expect(px[mid]).toBeLessThan(0xe3);
  });
});

describe("bare canvas", () => {
  const mesh = hexToRgb("#f7f7f5");
  const behind = hexToRgb("#c9a079");
  const tile = meshTile(CELL, mesh, behind);
  const px = (x: number, y: number) => {
    const o = (Math.floor(y) * tile.size + Math.floor(x)) * 4;
    return { r: tile.data[o], g: tile.data[o + 1], b: tile.data[o + 2] };
  };

  it("shows what is behind through the holes at the cell corners", () => {
    // Just inside a hole, away from the thread's shadow (bottom-right side).
    const inHole = px(CELL - CELL * 0.1, CELL - CELL * 0.1);
    expect(deltaE(inHole, behind)).toBeLessThan(8);
  });

  it("has threads in the canvas colour through the cell centres", () => {
    const onThread = px(CELL * 0.5, CELL * 0.5);
    expect(deltaE(onThread, mesh)).toBeLessThan(6);
  });

  it("has holes the size real 18-count canvas has", () => {
    let holes = 0;
    for (let y = 0; y < tile.size; y++) for (let x = 0; x < tile.size; x++) if (px(x, y).b < 200) holes++;
    const share = holes / (tile.size * tile.size);
    expect(share).toBeGreaterThan((1 - MESH_THREAD) ** 2 * 0.85);
    expect(share).toBeLessThan((1 - MESH_THREAD) ** 2 * 1.2);
  });

  it("repeats without a seam", () => {
    for (let i = 0; i < tile.size; i++) {
      // The first and last rows sit symmetrically about a hole, so they match.
      expect(Math.abs(px(i, 0).g - px(i, tile.size - 1).g)).toBeLessThan(40);
    }
  });
});
