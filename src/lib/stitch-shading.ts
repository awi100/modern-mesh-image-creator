// The look of one finished tent stitch, and of bare canvas, for the
// "Completed" preview.
//
// The old preview drew each stitch as three thin diagonal hairlines with the
// mesh showing between them. It read as hatching rather than stitching, and
// small lettering — the LE CREUSET on the lid designs — was hard to read
// because each letter was a few faint lines with gaps.
//
// AI renders (made outside the app in December 2026) showed what a finished
// canvas photograph looks like: every stitch is a plump grain running from hole
// to hole, the two twisted plies of the pearl cotton show as grooves across it,
// light comes from the top left, and the gaps between neighbouring stitches are
// dark crevices. Bare canvas is white mesh with a tan surface showing through
// square holes. But those renders redraw the design: one dropped the lettering,
// another stitched the S wrong, a third re-drew the script and the pot. A
// product photo has to be the chart, stitch for stitch.
//
// So the look is copied and the drawing is not. Everything here is lighting
// maths on ONE stitch and ONE patch of mesh; stitch-preview.ts stamps the stitch
// once per charted stitch, in its own thread colour, exactly where the chart
// puts it. Nothing is generated, so nothing can be dropped or invented.
//
// Three things are deliberate:
//
// - **The colour stays the thread's.** Each stitch's shading is scaled so its
//   AVERAGE is the palette colour: the highlights are lighter and the shadows
//   darker, but the thread reads as the colour that is charted (tested).
// - **Black is still a thread.** Multiplying #000000 by any shade is #000000,
//   the failure darkenColor in stitch-preview.ts already fixed once. The lit
//   side is lifted by a small fixed amount, so 310 shows its plies (tested).
// - **The same design renders the same image every time.** Each stitch varies a
//   little — brightness, twist, a hair of angle — so the result does not look
//   machine-made, but the variation is chosen by the stitch's position, not by
//   Math.random, so a download matches what was on screen.
//
// Pure: no DOM, so it can be tested. Coordinates are in cells, x to the right
// and y DOWN, matching the canvas.

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Light from the top left and in front, as a photograph of a canvas is lit. */
const LIGHT = normalize([-0.5, -0.65, 1]);
/** Blinn-Phong half vector, for the sheen of mercerised pearl cotton. */
const HALF = normalize([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);
const SQRT1_2 = Math.SQRT1_2;

function normalize(v: number[]): number[] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

/** A small seeded PRNG (mulberry32), so variation is repeatable. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Which variant a stitch at (col, row) uses: fixed by position, never random. */
export function variantFor(col: number, row: number, count: number): number {
  let h = Math.imul(col + 0x9e37, 0x85ebca6b) ^ Math.imul(row + 0x7f4a, 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2d);
  h ^= h >>> 15;
  return (h >>> 0) % Math.max(1, count);
}

// ---------------------------------------------------------------------------
// One stitch
// ---------------------------------------------------------------------------

/**
 * The shape of a stitch, in cells. A tent stitch on the front of the canvas
 * runs from the hole at its cell's bottom-left corner to the hole at the top
 * right, so its axis is the "/" diagonal (length √2 between holes). The grain
 * seen in a photograph is a little shorter than that — the thread dives into
 * the hole at each end — and a little WIDER than the 0.707-cell spacing
 * between neighbours: pearl cotton covers 18-count canvas, so neighbouring
 * stitches touch, and the seam between them is where each one rounds away
 * from the light, not a gap.
 */
export interface StitchShape {
  /** Half the grain's length along the "/" axis. */
  halfLength: number;
  /** Half its width across the axis. */
  halfWidth: number;
  /** Distance between ply grooves along the thread. */
  twistPeriod: number;
  /** Shifts the grooves along the thread, so neighbours do not line up. */
  twistPhase: number;
  /** A hair of rotation away from 45°, in radians. */
  tilt: number;
  /** Overall brightness, around 1. */
  brightness: number;
}

export const BASE_STITCH: StitchShape = {
  halfLength: 0.78,
  halfWidth: 0.4,
  twistPeriod: 0.3,
  twistPhase: 0,
  tilt: 0,
  brightness: 1,
};

/**
 * The stitch variants a render draws from, built once per render.
 * Variation is small: enough to stop the canvas looking printed, never enough
 * to read as a different colour or a different stitch.
 */
export function stitchVariants(count: number, seed = 1): StitchShape[] {
  const rand = seededRandom(seed);
  const out: StitchShape[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      halfLength: BASE_STITCH.halfLength * (0.97 + rand() * 0.06),
      halfWidth: BASE_STITCH.halfWidth * (0.97 + rand() * 0.06),
      twistPeriod: BASE_STITCH.twistPeriod * (0.94 + rand() * 0.12),
      twistPhase: rand(),
      tilt: (rand() - 0.5) * 0.08,
      brightness: 0.965 + rand() * 0.07,
    });
  }
  return out;
}

/**
 * Lighting of one stitch, before it has a colour.
 *
 * The sprite is `2 * cellPx` square and centred on the stitch's cell, so a
 * grain may reach past its own cell toward the holes it ends in.
 * `shade` multiplies the thread colour (its alpha-weighted mean is 1, so the
 * thread averages to its own colour), `spec` is the sheen added toward white,
 * and `alpha` is coverage.
 */
export interface StitchShading {
  size: number;
  shade: Float32Array;
  spec: Float32Array;
  alpha: Float32Array;
}

/** Angle between the thread and the normal to its ply grooves (radians). */
const TWIST_ANGLE = 0.62;
/** Supersampling per axis, for smooth edges at small cell sizes. */
const SAMPLES = 3;

export function shadeStitch(cellPx: number, shape: StitchShape = BASE_STITCH): StitchShading {
  const size = Math.max(2, Math.round(cellPx * 2));
  const n = size * size;
  const shade = new Float32Array(n);
  const spec = new Float32Array(n);
  const alpha = new Float32Array(n);

  const { halfLength: L, halfWidth: W } = shape;
  const H = W * 0.55; // a flattened, lying-down thread rather than a tube
  const cosT = Math.cos(shape.tilt);
  const sinT = Math.sin(shape.tilt);
  const twistU = Math.cos(TWIST_ANGLE);
  const twistV = Math.sin(TWIST_ANGLE);
  // The grain's edge is softened over about one pixel, whatever the cell size.
  const edge = 1.2 / (cellPx * W);

  let shadeSum = 0;
  let alphaSum = 0;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let a = 0;
      let sh = 0;
      let sp = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          // Sample point relative to the cell centre, in cells.
          const x = (px + (sx + 0.5) / SAMPLES) / cellPx - size / cellPx / 2;
          const y = (py + (sy + 0.5) / SAMPLES) / cellPx - size / cellPx / 2;
          // u runs along the stitch toward the top-right hole, v across it.
          const u0 = (x - y) * SQRT1_2;
          const v0 = (x + y) * SQRT1_2;
          const u = u0 * cosT - v0 * sinT;
          const v = u0 * sinT + v0 * cosT;

          const s = u / L;
          const t = v / W;
          const r2 = s * s + t * t;
          if (r2 >= 1) continue;
          const cover = clamp01((1 - Math.sqrt(r2)) / edge);
          if (cover <= 0) continue;

          // Normal of the ellipsoidal grain, in (u, v, z).
          const z = Math.sqrt(1 - r2);
          let nu = s / L;
          let nv = t / W;
          let nz = z / H;

          // The plies: grooves cross the thread at an angle, each ply between
          // two grooves is its own small rounded ridge.
          const p = (u * twistU + v * twistV) / shape.twistPeriod + shape.twistPhase;
          const f = p - Math.floor(p);
          const crest = Math.sin(Math.PI * f);
          const slope = Math.cos(Math.PI * f) * 0.9;
          nu += slope * twistU;
          nv += slope * twistV;
          const len = Math.hypot(nu, nv, nz) || 1;
          nu /= len;
          nv /= len;
          nz /= len;

          // Back to image axes for the light.
          const nx = (nu + nv) * SQRT1_2;
          const ny = (nv - nu) * SQRT1_2;
          const diffuse = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
          const hdot = Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]);

          // Kept gentle on purpose. A stitch's own light and shade must stay
          // well inside the difference between two threads, or a one-stitch
          // line of a darker colour — lettering, outlines — disappears into
          // the texture of the colour around it.
          const groove = 0.84 + 0.16 * Math.sqrt(crest);
          // The thread darkens where it turns down into a hole.
          const ends = 1 - 0.28 * smoothstep(0.72, 1, Math.abs(s));
          // And along its edges, where it tucks under the next stitch.
          const sides = 1 - 0.2 * smoothstep(0.72, 1, Math.abs(t));

          sh += cover * (0.55 + 0.55 * diffuse) * groove * ends * sides;
          sp += cover * Math.pow(hdot, 30) * 0.28 * crest * ends;
          a += cover;
        }
      }
      const i = py * size + px;
      const k = SAMPLES * SAMPLES;
      alpha[i] = a / k;
      if (a > 0) {
        shade[i] = (sh / a) * shape.brightness;
        spec[i] = sp / a;
        shadeSum += shade[i] * alpha[i];
        alphaSum += alpha[i];
      }
    }
  }

  // Scale so the stitch averages to exactly its thread colour.
  if (alphaSum > 0) {
    const mean = shadeSum / alphaSum;
    const scale = shape.brightness / mean;
    for (let i = 0; i < n; i++) shade[i] *= scale;
  }

  return { size, shade, spec, alpha };
}

/** How far the lit side of a dark stitch is lifted, in levels of 255, per unit of shade above 1. */
const DARK_LIFT = 46;
/** Roughly the brightest a stitch is lit, above 1 (its shade averages 1). */
const MAX_HIGHLIGHT = 0.3;

/**
 * One lit pixel of a stitch.
 *
 * Light and shade both MULTIPLY, which keeps the thread's hue and saturation
 * on its lit side. Mixing highlights toward white instead washed every bright
 * thread out: a solid area of 608 averaged 17 ΔE off its colour. Where the
 * multiply would push a channel past 255 the brightness it asked for is kept
 * by moving toward white just enough, or a pale thread (10, 14, 445) could
 * never be lit as bright as it is. Only the sheen goes toward white freely, as
 * real sheen does, and a fixed lift on the lit side gives black — which no
 * multiply can lighten — its plies.
 */
function litPixel(rgb: Rgb, shade: number, spec: number, out: Uint8ClampedArray, o: number): void {
  // Highlights are held below the point where the brightest channel would
  // clip. Clipping (or spilling the excess toward white) bleaches a pale or
  // vivid thread's highlight to white, which took a pale mint to near-grey and
  // halved the saturation of 307 yellow. Held back, every pixel of a stitch is
  // the thread's own hue; a thread near white simply has softer highlights.
  if (shade > 1) {
    const top = Math.max(rgb.r, rgb.g, rgb.b);
    const room = top > 0 ? 255 / top - 1 : Infinity;
    shade = 1 + (shade - 1) * Math.min(1, room / MAX_HIGHLIGHT);
  }
  let r = rgb.r * shade;
  let g = rgb.g * shade;
  let b = rgb.b * shade;
  // The lift is for dark threads only: on a bright one it is grey added to the
  // colour. Black, which no multiply can lighten, needs it to show its plies.
  // Judged by the strongest channel, so a dark but saturated navy (820) is
  // left to its own multiply rather than greyed.
  const darkness = Math.max(0, 1 - Math.max(rgb.r, rgb.g, rgb.b) / 90);
  const lift = Math.max(0, shade - 1) * DARK_LIFT * darkness;
  r += lift * (1 - r / 255);
  g += lift * (1 - g / 255);
  b += lift * (1 - b / 255);
  out[o] = r + (255 - r) * spec;
  out[o + 1] = g + (255 - g) * spec;
  out[o + 2] = b + (255 - b) * spec;
}

/** RGBA pixels of a stitch in one thread colour. */
export function tintStitch(shading: StitchShading, rgb: Rgb): Uint8ClampedArray {
  const { size, shade, spec, alpha } = shading;
  const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = alpha[i];
    if (a <= 0) continue;
    const o = i * 4;
    litPixel(rgb, shade[i], spec[i], out, o);
    out[o + 3] = Math.round(a * 255);
  }
  return out;
}

/**
 * The dark crevice around a stitch: a soft, larger shadow drawn under every
 * stitch before any grain, so the gaps between neighbours read as deep thread
 * rather than as bare canvas, and the edge of a stitched area casts onto the
 * mesh beside it. Same sprite geometry as `shadeStitch`.
 */
export function creviceSprite(cellPx: number, rgb: Rgb): Uint8ClampedArray {
  const size = Math.max(2, Math.round(cellPx * 2));
  const out = new Uint8ClampedArray(size * size * 4);
  // Long enough to fill both holes the stitch ends in (they are 0.707 out),
  // solid until past them, so where four stitches meet at a hole it reads as
  // thread going down into shadow, not as bare mesh peeking through.
  const L = 0.86;
  const W = 0.46;
  // A shadow in the thread's own colour, lifted a little so a dark thread's
  // crevice is still a shadow rather than a hole.
  const dark = (c: number) => Math.round(c * 0.55 + 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) / cellPx - size / cellPx / 2;
      const y = (py + 0.5) / cellPx - size / cellPx / 2;
      const u = (x - y) * SQRT1_2;
      const v = (x + y) * SQRT1_2;
      const r = Math.sqrt((u / L) ** 2 + (v / W) ** 2);
      if (r >= 1) continue;
      const o = (py * size + px) * 4;
      out[o] = dark(rgb.r);
      out[o + 1] = dark(rgb.g);
      out[o + 2] = dark(rgb.b);
      out[o + 3] = Math.round(255 * (1 - smoothstep(0.86, 1, r)));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Keeping a stitched area the colour of its thread
// ---------------------------------------------------------------------------

function toLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function toSrgb(l: number): number {
  const c = l <= 0 ? 0 : l >= 1 ? 1 : l;
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(v * 255);
}

/**
 * The colour a solid area of one thread reads as from a little way off: a 4 x 4
 * patch is stamped exactly as the preview stamps it (crevices, then stitches,
 * variants by position) and the middle 2 x 2 cells are averaged in linear
 * light, which is how the eye blends texture it cannot resolve.
 *
 * `lit` is the colour the stitches are tinted with, `thread` the thread itself
 * (its crevices are always the real thread's shadow).
 */
export function solidAreaColour(cellPx: number, shadings: readonly StitchShading[], lit: Rgb, thread: Rgb): Rgb {
  const N = 4;
  const W = N * cellPx;
  const size = shadings[0].size;
  const off = Math.round((size - cellPx) / 2);
  const buf = new Float32Array(W * W * 3);
  // Anything not covered in the middle of a solid area is the thread's own
  // shadow, as in the preview, where every stitch has a crevice under it.
  const shadow = (c: number) => toLinear(Math.round(c * 0.55 + 4));
  for (let i = 0; i < W * W; i++) {
    buf[i * 3] = shadow(thread.r);
    buf[i * 3 + 1] = shadow(thread.g);
    buf[i * 3 + 2] = shadow(thread.b);
  }
  const stamp = (data: Uint8ClampedArray, ox: number, oy: number) => {
    for (let y = 0; y < size; y++) {
      const ty = oy + y;
      if (ty < 0 || ty >= W) continue;
      for (let x = 0; x < size; x++) {
        const tx = ox + x;
        if (tx < 0 || tx >= W) continue;
        const o = (y * size + x) * 4;
        const a = data[o + 3] / 255;
        if (a <= 0) continue;
        const t = (ty * W + tx) * 3;
        buf[t] = buf[t] * (1 - a) + toLinear(data[o]) * a;
        buf[t + 1] = buf[t + 1] * (1 - a) + toLinear(data[o + 1]) * a;
        buf[t + 2] = buf[t + 2] * (1 - a) + toLinear(data[o + 2]) * a;
      }
    }
  };
  const crevice = creviceSprite(cellPx, thread);
  const tinted = shadings.map((s) => tintStitch(s, lit));
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) stamp(crevice, c * cellPx - off, r * cellPx - off);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      stamp(tinted[variantFor(c, r, tinted.length)], c * cellPx - off, r * cellPx - off);
    }
  }
  const sum = [0, 0, 0];
  for (let y = cellPx; y < 3 * cellPx; y++) {
    for (let x = cellPx; x < 3 * cellPx; x++) {
      const t = (y * W + x) * 3;
      sum[0] += buf[t];
      sum[1] += buf[t + 1];
      sum[2] += buf[t + 2];
    }
  }
  const n = 4 * cellPx * cellPx;
  return { r: toSrgb(sum[0] / n), g: toSrgb(sum[1] / n), b: toSrgb(sum[2] / n) };
}

/**
 * The colour to tint a thread's stitches with so that a solid area of it reads
 * as the thread's own colour, despite the shadows between stitches.
 *
 * Without this every area came out darker and duller than its thread — a
 * median of 9 ΔE and 18 for the bright oranges — which on a preview people
 * judge colour from is the wrong way to be wrong. A few rounds of correcting
 * the tint by what the area missed by, in linear light, bring it back. A thread
 * already at the limit cannot be pushed further: BLANC cannot be tinted whiter
 * than white, and black keeps the small lift that shows its plies.
 */
export function calibratedTint(cellPx: number, shadings: readonly StitchShading[], thread: Rgb, rounds = 5): Rgb {
  // Two corrections, both in linear light and both along the thread's own hue:
  // brightness scales the whole tint, saturation scales how far it sits from
  // grey. Correcting each channel separately matched the average exactly but
  // did it by adding the colour's complement wherever a channel had no room
  // left — grey, by another route.
  const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const spread = (c: number[]) => {
    const y = lum(c);
    return Math.hypot(c[0] - y, c[1] - y, c[2] - y);
  };
  const base = [toLinear(thread.r), toLinear(thread.g), toLinear(thread.b)];
  const targetY = lum(base);
  const targetS = spread(base);
  const baseY = targetY;
  let bright = 1;
  let sat = 1;
  // Neither correction may push a channel outside 0..1: clipping one channel
  // and not the others is a change of hue, and it made 603 read orange.
  const maxBright = () => 1 / Math.max(...base.map((v) => baseY + (v - baseY) * sat), 1e-6);
  const maxSat = () => {
    const y = baseY * bright;
    let limit = 4;
    for (const v of base) {
      const d = v * bright - y;
      if (d > 1e-9) limit = Math.min(limit, (1 - y) / d);
      else if (d < -1e-9) limit = Math.min(limit, y / -d);
    }
    return limit;
  };
  const make = () => {
    const y = baseY * bright;
    return base.map((v) => {
      const c = y + (v * bright - y) * sat;
      return c < 0 ? 0 : c > 1 ? 1 : c;
    });
  };
  for (let i = 0; i < rounds; i++) {
    const lit = make();
    const got = solidAreaColour(cellPx, shadings, { r: toSrgb(lit[0]), g: toSrgb(lit[1]), b: toSrgb(lit[2]) }, thread);
    const have = [toLinear(got.r), toLinear(got.g), toLinear(got.b)];
    const haveY = lum(have);
    const haveS = spread(have);
    if (haveY > 1e-5 && targetY > 0) bright = Math.min(maxBright(), bright * (targetY / haveY));
    if (haveS > 1e-5 && targetS > 1e-5) sat = Math.max(0, Math.min(maxSat(), sat * (targetS / haveS)));
  }
  const lit = make();
  return { r: toSrgb(lit[0]), g: toSrgb(lit[1]), b: toSrgb(lit[2]) };
}

// ---------------------------------------------------------------------------
// Bare canvas
// ---------------------------------------------------------------------------

/** Width of a mesh thread, as a fraction of the hole-to-hole pitch. */
export const MESH_THREAD = 0.42;

/**
 * A 2 x 2 cell tile of bare canvas: mesh threads in `meshRgb` running through
 * the cell centres, with `behindRgb` showing through the square holes at the
 * cell corners. The tile repeats seamlessly. Threads cross over and under
 * alternately, as woven canvas does, and cast a little shadow onto whatever is
 * behind.
 */
export function meshTile(cellPx: number, meshRgb: Rgb, behindRgb: Rgb): { size: number; data: Uint8ClampedArray } {
  const size = Math.max(2, Math.round(cellPx * 2));
  const data = new Uint8ClampedArray(size * size * 4);
  const half = MESH_THREAD / 2;
  const shadowShift = 0.09;
  const k = 2;

  // Distance outside the thread band nearest (x), in cells; <= 0 means inside.
  const bandDist = (x: number) => Math.abs(x - Math.floor(x) - 0.5) - half;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < k; sy++) {
        for (let sx = 0; sx < k; sx++) {
          const x = ((px + (sx + 0.5) / k) / size) * 2;
          const y = ((py + (sy + 0.5) / k) / size) * 2;
          const dv = bandDist(x); // vertical thread (runs down, centred on x)
          const dh = bandDist(y); // horizontal thread
          let col: Rgb;
          let f: number;
          if (dv <= 0 || dh <= 0) {
            // On a thread. At a crossing, alternate which one is on top.
            const verticalOnTop = (Math.floor(x) + Math.floor(y)) % 2 === 0;
            const useVertical = dv <= 0 && (dh > 0 || verticalOnTop);
            const across = useVertical
              ? (x - Math.floor(x) - 0.5) / half
              : (y - Math.floor(y) - 0.5) / half;
            // Round thread lit from the top left: brighter on the near side.
            f = 0.9 + 0.1 * Math.sqrt(Math.cos((across * Math.PI) / 2)) - 0.03 * across;
            // The thread that passes underneath darkens a little as it goes under.
            if (dv > 0 || dh > 0) {
              const toCrossing = useVertical ? -dh : -dv;
              f *= 1 - 0.05 * smoothstep(-0.12, 0, -toCrossing);
            }
            col = meshRgb;
          } else {
            // In a hole: what is behind, shaded where a thread shades it.
            const sdv = bandDist(x - shadowShift);
            const sdh = bandDist(y - shadowShift);
            const nearest = Math.min(sdv, sdh);
            f = 1 - 0.2 * (1 - smoothstep(-0.04, 0.2, nearest));
            col = behindRgb;
          }
          const lift = f > 1 ? (f - 1) * 255 : 0;
          r += Math.min(255, col.r * Math.min(1, f) + lift);
          g += Math.min(255, col.g * Math.min(1, f) + lift);
          b += Math.min(255, col.b * Math.min(1, f) + lift);
        }
      }
      const o = (py * size + px) * 4;
      data[o] = r / (k * k);
      data[o + 1] = g / (k * k);
      data[o + 2] = b / (k * k);
      data[o + 3] = 255;
    }
  }
  return { size, data };
}
