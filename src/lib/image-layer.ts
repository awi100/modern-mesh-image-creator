// Sizing and placing an imported photo on its own layer.
//
// Image import used to convert the photo at the size of the whole canvas and
// drop it on a new layer, so a logo meant for one corner arrived filling the
// design, and the only way to make it smaller was to redraw it. It now enters
// the same placement mode as a shape: it floats over the canvas, can be dragged
// and resized with − / +, and becomes a layer when Done is pressed.
//
// Resizing RE-SAMPLES THE PHOTO at the new size, the way a shape is
// re-rasterised from its geometry, rather than shrinking the stitches it
// already became — a 112-stitch conversion squeezed into 40 by nearest
// neighbour throws detail away at random, where sampling the original at 40
// keeps what is there.
//
// The colours, though, are fixed when the dialog closes. The converter picks
// its palette with randomly seeded k-means, so converting again at each size
// would hand back a slightly different set of threads every press of − or +,
// and the swaps made in the dialog are keyed to the threads it picked. Every
// size is therefore drawn from the palette the preview showed, mapped exactly
// the way the converter maps its own grid — so at the starting size the result
// is the preview, stitch for stitch (see the test).
//
// Pure and DOM-free: an ImageData is only read for `data`, `width` and
// `height`, so tests can pass a plain object.

import { findNearestFromSubset, isNearWhite, type DmcColor } from "./dmc-pearl-cotton";
import type { PixelGrid } from "./layer-import";
import { cleanStrays, type StrayLevel } from "./stray-stitches";

/** The parts of an ImageData this module reads. */
export interface ImagePixels {
  data: Uint8ClampedArray | ArrayLike<number>;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * What the import dialog hands the editor for placing: the photo itself and
 * everything needed to convert it again at another size the way the preview did.
 */
export interface ImageLayerSource {
  image: ImagePixels;
  /** The threads the preview picked, before any swap. */
  palette: DmcColor[];
  /** Swaps made in the dialog: detected thread -> chosen thread. */
  swaps: Map<string, string>;
  treatWhiteAsEmpty: boolean;
  /** Fold stray stitches in at every size, as the preview did. */
  tidy?: StrayLevel;
}

/** − / + move the image by this fraction of its fit-to-canvas size. */
export const IMAGE_SCALE_STEP = 0.05;
/** The smallest an image can be made, as a fraction of its fit size. */
export const MIN_IMAGE_SCALE = 0.05;

/**
 * The largest size with the image's proportions that fits the canvas.
 *
 * Rounded exactly as `processImageToGrid` rounds its own letterbox, so the
 * starting size here is the size the preview drew.
 */
export function fitImageSize(imageWidth: number, imageHeight: number, canvasWidth: number, canvasHeight: number): Size {
  if (imageWidth <= 0 || imageHeight <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const imageAspect = imageWidth / imageHeight;
  const canvasAspect = canvasWidth / canvasHeight;
  if (imageAspect > canvasAspect) {
    return { width: canvasWidth, height: Math.max(1, Math.round(canvasWidth / imageAspect)) };
  }
  return { width: Math.max(1, Math.round(canvasHeight * imageAspect)), height: canvasHeight };
}

/** The image's size at `scale` of its fit size: never below 1 stitch, never past the fit. */
export function scaledImageSize(fit: Size, scale: number): Size {
  const s = Math.min(1, Math.max(0, scale));
  return {
    width: Math.min(fit.width, Math.max(1, Math.round(fit.width * s))),
    height: Math.min(fit.height, Math.max(1, Math.round(fit.height * s))),
  };
}

/**
 * One press of − (direction -1) or + (+1).
 *
 * Rounded to whole percent so repeated presses land on 0.95, 0.9, ... rather
 * than drifting by floating-point error, and clamped to [MIN_IMAGE_SCALE, 1]:
 * larger than the fit size would push part of the photo off the canvas.
 */
export function stepImageScale(scale: number, direction: number): number {
  const next = Math.round((scale + Math.sign(direction) * IMAGE_SCALE_STEP) * 100) / 100;
  return Math.min(1, Math.max(MIN_IMAGE_SCALE, next));
}

/**
 * Convert the photo to exactly `width` x `height` stitches using a FIXED palette.
 *
 * Each stitch samples the centre pixel of its cell and takes the nearest thread
 * in `palette` — the same sampling and mapping `processImageToGrid` uses for its
 * own grid. A transparent pixel, or a near-white one when `treatWhiteAsEmpty`,
 * is left empty.
 */
export function renderImageAtSize(
  image: ImagePixels,
  width: number,
  height: number,
  palette: readonly DmcColor[],
  treatWhiteAsEmpty: boolean,
  whiteThreshold = 250,
): PixelGrid {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const grid: PixelGrid = Array.from({ length: h }, () => Array<string | null>(w).fill(null));
  if (w === 0 || h === 0 || palette.length === 0 || image.width <= 0 || image.height <= 0) return grid;

  const subset = palette as DmcColor[];
  const cellWidth = image.width / w;
  const cellHeight = image.height / h;
  const { data } = image;
  // The converter memoises nothing per colour either, but a photo is mostly
  // runs of the same few RGB values and Lab conversion is not free.
  const nearest = new Map<number, string>();

  for (let gy = 0; gy < h; gy++) {
    const y1 = Math.floor(gy * cellHeight);
    const y2 = Math.floor((gy + 1) * cellHeight);
    const cy = Math.min(image.height - 1, Math.floor((y1 + y2) / 2));
    for (let gx = 0; gx < w; gx++) {
      const x1 = Math.floor(gx * cellWidth);
      const x2 = Math.floor((gx + 1) * cellWidth);
      const cx = Math.min(image.width - 1, Math.floor((x1 + x2) / 2));
      const idx = (cy * image.width + cx) * 4;
      if (data[idx + 3] < 128) continue;
      const r = data[idx], g = data[idx + 1], b = data[idx + 2];
      if (treatWhiteAsEmpty && isNearWhite(r, g, b, whiteThreshold)) continue;
      const key = (r << 16) | (g << 8) | b;
      let dmc = nearest.get(key);
      if (dmc === undefined) {
        dmc = findNearestFromSubset(r, g, b, subset).dmcNumber;
        nearest.set(key, dmc);
      }
      grid[gy][gx] = dmc;
    }
  }
  return grid;
}

/** Apply the dialog's colour swaps (detected thread -> chosen thread). */
export function applyColorSwaps(grid: PixelGrid, swaps: ReadonlyMap<string, string>): PixelGrid {
  if (swaps.size === 0) return grid;
  return grid.map((row) => row.map((cell) => (cell && swaps.has(cell) ? swaps.get(cell)! : cell)));
}

/** The photo as stitches at one size, everything chosen in the dialog applied: what is placed. */
export function imageLayerPixels(source: ImageLayerSource, width: number, height: number): PixelGrid {
  const grid = renderImageAtSize(source.image, width, height, source.palette, source.treatWhiteAsEmpty);
  // Before the swaps, as in the preview, so a swap can't change what is a stray.
  return applyColorSwaps(cleanStrays(grid, source.tidy ?? "off").grid, source.swaps);
}

/** Keep a box of `size` inside the canvas: the top-left that is nearest `pos` and still fits. */
export function clampPosition(pos: { x: number; y: number }, size: Size, canvasWidth: number, canvasHeight: number) {
  return {
    x: Math.max(0, Math.min(canvasWidth - size.width, Math.round(pos.x))),
    y: Math.max(0, Math.min(canvasHeight - size.height, Math.round(pos.y))),
  };
}

/** The top-left that centres a box of `size` on the canvas. */
export function centredPosition(size: Size, canvasWidth: number, canvasHeight: number) {
  return clampPosition(
    { x: Math.floor((canvasWidth - size.width) / 2), y: Math.floor((canvasHeight - size.height) / 2) },
    size,
    canvasWidth,
    canvasHeight,
  );
}

/**
 * Where the image goes when it changes size: it grows and shrinks about its own
 * centre, so it stays over what it was placed on, then is pulled back inside the
 * canvas if growing pushed an edge off.
 */
export function resizeAboutCentre(
  pos: { x: number; y: number },
  from: Size,
  to: Size,
  canvasWidth: number,
  canvasHeight: number,
) {
  const cx = pos.x + from.width / 2;
  const cy = pos.y + from.height / 2;
  return clampPosition({ x: cx - to.width / 2, y: cy - to.height / 2 }, to, canvasWidth, canvasHeight);
}

/**
 * Stamp `pixels` onto an empty canvas-sized grid at (x, y) — the new layer.
 *
 * Anything outside the canvas is dropped, and the result is always exactly
 * canvas-sized with every row the same length.
 */
export function stampOnCanvas(
  pixels: PixelGrid,
  x: number,
  y: number,
  canvasWidth: number,
  canvasHeight: number,
): PixelGrid {
  const out: PixelGrid = Array.from({ length: canvasHeight }, () => Array<string | null>(canvasWidth).fill(null));
  for (let py = 0; py < pixels.length; py++) {
    const ty = y + py;
    if (ty < 0 || ty >= canvasHeight) continue;
    const row = pixels[py];
    if (!row) continue;
    for (let px = 0; px < row.length; px++) {
      const tx = x + px;
      if (tx < 0 || tx >= canvasWidth) continue;
      if (row[px]) out[ty][tx] = row[px];
    }
  }
  return out;
}
