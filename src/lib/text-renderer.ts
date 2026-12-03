// Text to pixel grid rendering for needlepoint designs.
//
// WHY THIS RENDERS THE WHOLE STRING AT ONCE
//
// It used to render each character on its own canvas and then stack the
// results, which broke letterforms in two compounding ways:
//
//  1. Every glyph was scaled so that ITS OWN bounding box equalled
//     `heightInStitches`. A lowercase "e" was therefore blown up to the same
//     height as a capital "H", and a full stop became a square the height of
//     the line. "Hello" came out as five letters of identical height.
//  2. Each glyph was then trimmed (discarding where it sat relative to the
//     baseline) and re-centred vertically in the line. So even had the scaling
//     been right, the "e" would float in the middle of the line and the tail
//     of a "y" would ride up instead of hanging below.
//
// Together those are why text "did not look like the letters it was supposed
// to be". Both are structural: no threshold tweak fixes a glyph that is the
// wrong size and in the wrong place.
//
// Now: one font size for the whole string (derived from cap height, so it is
// the same whatever letters are typed), one shared baseline, one rasterisation
// pass. Letters sit on the baseline, x-height letters are short, descenders
// hang, and the shapes are whatever the font actually says they are.

export interface TextRenderOptions {
  text: string;
  fontFamily: string;
  /** Cap height — how tall a CAPITAL letter should be, in stitches. */
  heightInStitches: number;
  bold?: boolean;
  italic?: boolean;
  /** Extra stitches between characters, as tenths of the cap height. */
  letterSpacing?: number;
}

export interface BorderOptions {
  enabled: boolean;
  width: number;
  padding: number;
}

export interface RenderedText {
  pixels: (string | null)[][];
  width: number;
  height: number;
}

// Available fonts optimized for pixel rendering
export const TEXT_FONTS = [
  { id: "sans", name: "Sans Serif", family: "Arial, Helvetica, sans-serif", isCursive: false },
  { id: "serif", name: "Serif", family: "Georgia, Times New Roman, serif", isCursive: false },
  { id: "mono", name: "Monospace", family: "Courier New, monospace", isCursive: false },
  { id: "block", name: "Block", family: "Impact, Arial Black, sans-serif", isCursive: false },
  { id: "script", name: "Script", family: "Brush Script MT, cursive", isCursive: true },
  { id: "rounded", name: "Rounded", family: "Verdana, Geneva, sans-serif", isCursive: false },
  { id: "narrow", name: "Narrow", family: "Arial Narrow, sans-serif", isCursive: false },
  { id: "classic", name: "Classic", family: "Palatino Linotype, Book Antiqua, serif", isCursive: false },
  { id: "handwritten", name: "Handwritten", family: "Comic Sans MS, cursive", isCursive: true },
  { id: "stencil", name: "Stencil", family: "Stencil, fantasy", isCursive: false },
];

/**
 * Font size used for measurement before scaling. Large enough that cap-height
 * metrics are precise to well under a stitch after scaling down.
 */
const MEASURE_SIZE = 400;

/**
 * Alpha at which a cell counts as stitched, as a fraction of full opacity.
 *
 * Slightly under half: a stroke that lands exactly between two pixel centres
 * splits its coverage, and at 0.5 both halves drop out and the stroke
 * disappears. The previous code thresholded BRIGHTNESS against a white fill at
 * 180/255, which is ~0.3 alpha — so loose that antialiased edges were kept and
 * small text filled in solid.
 */
const INK_THRESHOLD = 0.45;

/** Below this, rescue thin strokes rather than return a blank line. */
const INK_RESCUE_THRESHOLD = 0.15;

const fontSpec = (size: number, family: string, bold: boolean, italic: boolean) =>
  `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}px ${family}`;

function newContext(width: number, height: number): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  return canvas.getContext("2d", { willReadFrequently: true });
}

/**
 * Cap height of a font at MEASURE_SIZE, in px.
 *
 * Measured from "H" rather than from the string being rendered, so the font
 * size does not change depending on which letters someone types — "Hello",
 * "hello" and "ooo" at the same setting all come out in the same size type.
 */
function capHeight(ctx: CanvasRenderingContext2D, family: string, bold: boolean, italic: boolean): number {
  ctx.font = fontSpec(MEASURE_SIZE, family, bold, italic);
  const m = ctx.measureText("H");
  const ascent = m.actualBoundingBoxAscent;
  // Fonts that report nothing useful (some fallbacks) get the usual ~0.72em.
  return ascent && ascent > 0 ? ascent : MEASURE_SIZE * 0.72;
}

/** Can this context space letters natively? Chrome/Safari yes, older no. */
function supportsLetterSpacing(ctx: CanvasRenderingContext2D): boolean {
  return "letterSpacing" in ctx;
}

interface LineLayout {
  text: string;
  width: number;
}

export interface TextBlockLayout {
  /** px font size used for EVERY glyph on EVERY line. */
  fontSize: number;
  /** Extra px inserted between characters. */
  spacingPx: number;
  /** Distance between consecutive baselines, px. */
  lineHeight: number;
  padX: number;
  padY: number;
  /** y of each line's baseline, in canvas px. */
  baselines: number[];
}

/**
 * The geometry of a text block, with no canvas involved.
 *
 * Split out so the thing that was actually broken can be tested: the font size
 * depends ONLY on the requested cap height and the font's own cap height, never
 * on which characters were typed. That is what stops "Hello" rendering as five
 * letters of identical height, and it is checked in text-renderer.test.ts.
 *
 * @param cap the font's cap height at MEASURE_SIZE, in px
 */
export function textBlockLayout(
  heightInStitches: number,
  cap: number,
  lineCount: number,
  letterSpacing = 0,
): TextBlockLayout {
  const scale = heightInStitches / cap;
  const fontSize = MEASURE_SIZE * scale;
  // letterSpacing is in tenths of the cap height, matching the old scale so
  // existing saved values keep roughly their previous effect.
  const spacingPx = (letterSpacing * heightInStitches) / 10;
  // Line box: cap height plus room for ascenders above and descenders below.
  const lineHeight = heightInStitches * 1.45;
  const padX = Math.ceil(Math.max(4, heightInStitches * 0.5));
  const padY = Math.ceil(Math.max(4, heightInStitches * 0.6));

  const baselines: number[] = [];
  for (let i = 0; i < Math.max(0, lineCount); i++) {
    // Baseline sits one cap height below the top of each line box.
    baselines.push(padY + i * lineHeight + heightInStitches);
  }

  return { fontSize, spacingPx, lineHeight, padX, padY, baselines };
}

/**
 * Renders text to a pixel grid suitable for needlepoint.
 *
 * `heightInStitches` is the CAP height. A string with descenders ("gy") comes
 * back taller than that, and a string of only x-height letters comes back
 * shorter — which is what correct type does. The result is trimmed to its ink,
 * so `height` is the real stitched extent.
 *
 * @param dmcNumber DMC colour number for filled pixels (e.g. "310", "blanc")
 */
export function renderTextToPixels(
  options: TextRenderOptions,
  dmcNumber: string,
): RenderedText {
  const {
    text,
    fontFamily,
    heightInStitches,
    bold = false,
    italic = false,
    letterSpacing = 0,
  } = options;

  if (!text.trim() || heightInStitches <= 0) {
    return { pixels: [], width: 0, height: 0 };
  }

  const measureCtx = newContext(8, 8);
  if (!measureCtx) return { pixels: [], width: 0, height: 0 };

  const cap = capHeight(measureCtx, fontFamily, bold, italic);
  const lines = text.split("\n");
  // One scale for the whole string. This is the fix for letters coming out
  // all the same height: nothing here depends on the individual glyph.
  const { fontSize, spacingPx, lineHeight, padX, padY, baselines } = textBlockLayout(
    heightInStitches,
    cap,
    lines.length,
    letterSpacing,
  );
  if (!Number.isFinite(fontSize) || fontSize <= 0) {
    return { pixels: [], width: 0, height: 0 };
  }

  const ctx = measureCtx;
  ctx.font = fontSpec(fontSize, fontFamily, bold, italic);
  const native = spacingPx !== 0 && supportsLetterSpacing(ctx);
  if (native) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${spacingPx}px`;
  }

  const layouts: LineLayout[] = lines.map((line) => ({
    text: line,
    width: measureLineWidth(ctx, line, spacingPx, native),
  }));

  const maxWidth = Math.max(...layouts.map((l) => l.width), 1);

  const canvasWidth = Math.ceil(maxWidth) + padX * 2;
  const canvasHeight = Math.ceil(lineHeight * lines.length) + padY * 2;

  const draw = newContext(canvasWidth, canvasHeight);
  if (!draw) return { pixels: [], width: 0, height: 0 };

  draw.font = fontSpec(fontSize, fontFamily, bold, italic);
  if (native) {
    (draw as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${spacingPx}px`;
  }
  draw.textBaseline = "alphabetic";
  draw.textAlign = "left";
  // Transparent background and solid ink, so coverage is read straight off the
  // alpha channel instead of inferred from brightness over a white fill.
  draw.fillStyle = "#000000";

  layouts.forEach((layout, i) => {
    const baseline = baselines[i];
    // Centre each line horizontally within the block.
    const x = padX + (maxWidth - layout.width) / 2;
    if (native || spacingPx === 0) {
      draw.fillText(layout.text, x, baseline);
    } else {
      drawSpacedLine(draw, layout.text, x, baseline, spacingPx);
    }
  });

  return trimPixels(toPixels(draw, canvasWidth, canvasHeight, dmcNumber));
}

function measureLineWidth(
  ctx: CanvasRenderingContext2D,
  line: string,
  spacingPx: number,
  native: boolean,
): number {
  if (line === "") return 0;
  if (native || spacingPx === 0) return ctx.measureText(line).width;
  // Manual fallback: sum advances and add the gaps we will insert ourselves.
  const chars = [...line];
  let total = 0;
  for (const ch of chars) total += ctx.measureText(ch).width;
  return total + spacingPx * Math.max(0, chars.length - 1);
}

/**
 * Draw a line one character at a time at a SHARED baseline and font size.
 *
 * Only used where the browser cannot space letters itself. Kerning pairs are
 * lost, which at needlepoint resolutions is well under a stitch — unlike the
 * old per-character path, this changes nothing about each glyph's size or
 * vertical position.
 */
function drawSpacedLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  startX: number,
  baseline: number,
  spacingPx: number,
): void {
  let x = startX;
  for (const ch of [...line]) {
    ctx.fillText(ch, x, baseline);
    x += ctx.measureText(ch).width + spacingPx;
  }
}

/**
 * Read the canvas alpha channel into a DMC grid.
 *
 * If the strict threshold yields nothing — thin strokes at a small cap height
 * — it falls back to a looser one rather than returning an empty grid, because
 * faint text is recoverable and no text at all is not.
 */
function toPixels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dmcNumber: string,
): (string | null)[][] {
  const data = ctx.getImageData(0, 0, width, height).data;

  const atThreshold = (t: number) => {
    const cut = t * 255;
    const grid: (string | null)[][] = [];
    let any = false;
    for (let y = 0; y < height; y++) {
      const row: (string | null)[] = new Array(width).fill(null);
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] >= cut) {
          row[x] = dmcNumber;
          any = true;
        }
      }
      grid.push(row);
    }
    return { grid, any };
  };

  const strict = atThreshold(INK_THRESHOLD);
  if (strict.any) return strict.grid;
  return atThreshold(INK_RESCUE_THRESHOLD).grid;
}

/** Removes empty rows and columns from the edges of a pixel grid. */
function trimPixels(pixels: (string | null)[][]): RenderedText {
  if (pixels.length === 0) return { pixels: [], width: 0, height: 0 };

  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
  for (let y = 0; y < pixels.length; y++) {
    for (let x = 0; x < pixels[y].length; x++) {
      if (pixels[y][x] !== null) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX === -1) return { pixels: [], width: 0, height: 0 };

  const trimmed: (string | null)[][] = [];
  for (let y = minY; y <= maxY; y++) trimmed.push(pixels[y].slice(minX, maxX + 1));

  return { pixels: trimmed, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Adds a border around rendered text.
 *
 * @param borderDmcNumber Optional different colour for the border
 */
export function addBorder(
  rendered: RenderedText,
  borderOptions: BorderOptions,
  dmcNumber: string,
  borderDmcNumber?: string,
): RenderedText {
  if (!borderOptions.enabled || rendered.width === 0) return rendered;

  const { width: borderWidth, padding } = borderOptions;
  const effectiveBorderColor = borderDmcNumber || dmcNumber;

  const totalPadding = padding + borderWidth;
  const newWidth = rendered.width + totalPadding * 2;
  const newHeight = rendered.height + totalPadding * 2;

  const pixels: (string | null)[][] = [];
  for (let y = 0; y < newHeight; y++) {
    const row: (string | null)[] = [];
    for (let x = 0; x < newWidth; x++) {
      const onBorder =
        y < borderWidth ||
        y >= newHeight - borderWidth ||
        x < borderWidth ||
        x >= newWidth - borderWidth;

      if (onBorder) {
        row.push(effectiveBorderColor);
        continue;
      }
      const origX = x - totalPadding;
      const origY = y - totalPadding;
      const inside =
        origX >= 0 && origX < rendered.width && origY >= 0 && origY < rendered.height;
      row.push(inside ? rendered.pixels[origY][origX] : null);
    }
    pixels.push(row);
  }

  return { pixels, width: newWidth, height: newHeight };
}

/** Creates a simple preview canvas element from pixels. */
export function createPreviewCanvas(
  rendered: RenderedText,
  cellSize: number = 4,
  bgColor: string = "#1e293b",
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, rendered.width * cellSize);
  canvas.height = Math.max(1, rendered.height * cellSize);

  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let y = 0; y < rendered.height; y++) {
    for (let x = 0; x < rendered.width; x++) {
      const color = rendered.pixels[y]?.[x];
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
      }
    }
  }

  return canvas;
}
