// Pre-defined shapes for needlepoint designs.
//
// Shapes are TRUE GEOMETRY, rasterised at whatever size you ask for — not
// bitmaps that get stretched.
//
// They used to be ~10x12 hand-typed bitmaps run through a nearest-neighbour
// `scaleShape`. At the reference size they looked fine; at the size anyone
// actually uses them (a 60-stitch circle on a 112-stitch canvas) every edge
// pixel became a 6x6 block, so the "circle" was a blocky octagon, the "star"
// was an unrecognisable lump, and no amount of resizing improved it because
// there was no more information in the source. A 12px star has nothing to
// enlarge.
//
// Each shape now declares a membership test over normalised coordinates
// (u, v in [-1, 1]) and is sampled at the target resolution, so a 9-stitch
// circle and a 90-stitch circle are each the roundest circle representable at
// that size. Edges are supersampled and thresholded at 50% coverage, which is
// what keeps a diagonal reading as a smooth diagonal rather than a staircase
// of single pixels.

export type ShapeFill = "filled" | "outline";

export interface Shape {
  id: string;
  name: string;
  category: string;
  /**
   * Natural width / height. Only used to choose sensible default dimensions —
   * `renderShape` always fills exactly the box it is given, so a caller is free
   * to ignore this and stretch the shape.
   */
  aspect: number;
  /**
   * Is the normalised point inside the shape? `u` and `v` both run -1..1 across
   * the bounding box, with v increasing DOWNWARD (screen convention, so that
   * "triangle up" is narrow at the small-v end).
   */
  inside: (u: number, v: number) => boolean;
}

/**
 * Samples per pixel per axis when deciding edge coverage.
 *
 * 4 means 16 samples per cell. Below 3 the diagonals of a star visibly
 * staircase; above 4 costs more than it shows. A 200x200 shape is 640k
 * samples, which is a few milliseconds and only runs on a dialog interaction.
 */
const SUPERSAMPLE = 4;

/** Point-in-polygon (ray casting) over normalised vertices. */
function inPolygon(u: number, v: number, poly: readonly (readonly [number, number])[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    // Strict-above / not-above on one end only, so a vertex is counted once.
    if ((yi > v) !== (yj > v) && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) {
      hit = !hit;
    }
  }
  return hit;
}

/**
 * Stretch a polygon so its bounding box is exactly [-1, 1] on both axes.
 *
 * A 5-point star inscribed in the unit circle spans y in [-1, 0.809]: its top
 * point reaches the top of the box but its two legs stop well short of the
 * bottom. Dropped in unnormalised it renders off-centre with a dead band under
 * it, which is what made the old star look like it was sliding out of frame.
 */
function normalizePolygon(poly: readonly (readonly [number, number])[]): [number, number][] {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = (maxX - minX) / 2 || 1;
  const spanY = (maxY - minY) / 2 || 1;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  return poly.map(([x, y]) => [(x - midX) / spanX, (y - midY) / spanY]);
}

/** Vertices of a regular n-gon inscribed in the unit circle. */
function regularPolygon(sides: number, rotationDeg: number): [number, number][] {
  const pts: [number, number][] = [];
  const rot = (rotationDeg * Math.PI) / 180;
  for (let i = 0; i < sides; i++) {
    const a = rot + (i * 2 * Math.PI) / sides;
    pts.push([Math.cos(a), Math.sin(a)]);
  }
  return pts;
}

/** Vertices of an n-pointed star, alternating outer and inner radius. */
function starPolygon(points: number, innerRatio: number): [number, number][] {
  const pts: [number, number][] = [];
  // Start at -90deg so a point faces up (v increases downward).
  const rot = -Math.PI / 2;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? 1 : innerRatio;
    const a = rot + (i * Math.PI) / points;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

const HEXAGON_POLY = normalizePolygon(regularPolygon(6, 0));
// 0.382 is the ratio at which the arms of a 5-point star meet without the
// waist pinching — the classic pentagram inner radius.
const STAR_POLY = normalizePolygon(starPolygon(5, 0.382));

const ARROW_POLY = normalizePolygon([
  [-1, -0.38], [0.18, -0.38], [0.18, -1], [1, 0], [0.18, 1], [0.18, 0.38], [-1, 0.38],
]);

// Two opposing triangles with a knot in the middle.
const BOW_LEFT = normalizePolygon([[-1, -1], [-0.16, -0.22], [-0.16, 0.22], [-1, 1]]);
const BOW_RIGHT = normalizePolygon([[1, -1], [0.16, -0.22], [0.16, 0.22], [1, 1]]);

/**
 * Six petal discs around a centre disc.
 *
 * This was a polar rose (r <= |cos(2.5*theta)|), which is a tidy formula and a
 * poor low-resolution shape: its petals taper to nothing at the centre, so
 * below ~30 stitches they detach into unconnected blobs. Overlapping discs
 * stay joined at any size and read as a flower at 12 stitches.
 */
// Petals must TOUCH, not merge. Adjacent centres sit 2*orbit*sin(pi/N) apart,
// so a petal radius much over half that distance dissolves the gaps and the
// flower renders as a disc — which is what orbit 0.56 / radius 0.44 did.
// Here: spacing 0.729 against a diameter of 0.74, so neighbours just kiss.
const FLOWER_PETALS = 5;
const FLOWER_PETAL_ORBIT = 0.62;
const FLOWER_PETAL_RADIUS = 0.37;
const FLOWER_CENTRE_RADIUS = 0.28;
// A 5-petal ring is not symmetric top-to-bottom (one petal up, two down), so
// its natural box runs y in [-0.99, 0.872]. Mapped uniformly the flower sits
// high with a dead row beneath it, so x and y are fitted separately.
const FLOWER_ANGLES = Array.from(
  { length: FLOWER_PETALS },
  (_, i) => (i * 2 * Math.PI) / FLOWER_PETALS - Math.PI / 2,
);
const FLOWER_BOX = (() => {
  const xs = FLOWER_ANGLES.map((a) => Math.cos(a) * FLOWER_PETAL_ORBIT);
  const ys = FLOWER_ANGLES.map((a) => Math.sin(a) * FLOWER_PETAL_ORBIT);
  const minX = Math.min(...xs) - FLOWER_PETAL_RADIUS;
  const maxX = Math.max(...xs) + FLOWER_PETAL_RADIUS;
  const minY = Math.min(...ys) - FLOWER_PETAL_RADIUS;
  const maxY = Math.max(...ys) + FLOWER_PETAL_RADIUS;
  return {
    halfX: (maxX - minX) / 2,
    halfY: (maxY - minY) / 2,
    midY: (minY + maxY) / 2,
  };
})();

function flowerInside(u: number, v: number): boolean {
  const x = u * FLOWER_BOX.halfX;
  const y = v * FLOWER_BOX.halfY + FLOWER_BOX.midY;
  if (x * x + y * y <= FLOWER_CENTRE_RADIUS * FLOWER_CENTRE_RADIUS) return true;
  for (const a of FLOWER_ANGLES) {
    const dx = x - Math.cos(a) * FLOWER_PETAL_ORBIT;
    const dy = y - Math.sin(a) * FLOWER_PETAL_ORBIT;
    if (dx * dx + dy * dy <= FLOWER_PETAL_RADIUS * FLOWER_PETAL_RADIUS) return true;
  }
  return false;
}

/**
 * The classic implicit heart, (x^2 + y^2 - 1)^3 - x^2*y^3 <= 0.
 *
 * The curve is NOT centred on the origin and is NOT square: measured by dense
 * sampling, x spans [-1.139, 1.139] while y spans [-1.000, 1.236] — the lobes
 * rise to 1.236 but the bottom point stops at exactly -1. Mapping the box as
 * if it were symmetric flattens the top off (cutting the lobes, and with them
 * the notch between them) and leaves dead rows under the point, which is what
 * the previous constants did.
 */
// Inset ~1% from the true extents so the outermost row and column land just
// INSIDE the curve. Mapped to the exact extents, the bottom point touches the
// boundary at a single sample and falls below the 50% coverage rule, so the
// last row comes back blank and the heart looks clipped.
const HEART_HALF_X = 1.125;
const HEART_MID_Y = 0.118;
const HEART_HALF_Y = 1.105;

function heartInside(u: number, v: number): boolean {
  const x = u * HEART_HALF_X;
  // v runs downward and the lobes are at +y, hence the sign flip.
  const y = HEART_MID_Y - v * HEART_HALF_Y;
  const t = x * x + y * y - 1;
  return t * t * t - x * x * y * y * y <= 0;
}

/**
 * A disc with a second disc bitten out of its right side.
 *
 * The crescent that survives does NOT reach the right edge of the unit circle:
 * its horns stop at the two circles' intersection. Left unnormalised that
 * leaves a third of the box empty on the right, so the shape reads as badly
 * positioned rather than as a moon. x is refitted to the crescent's real
 * extent; y already spans the full box because the horns sit at +/-0.86 and
 * the outer rim reaches +/-1.
 */
const MOON_BITE_OFFSET = 0.52;
const MOON_BITE_RADIUS = 0.86;
// x where the two circles meet — the rightmost point of the crescent.
const MOON_MAX_X =
  (1 + MOON_BITE_OFFSET * MOON_BITE_OFFSET - MOON_BITE_RADIUS * MOON_BITE_RADIUS) /
  (2 * MOON_BITE_OFFSET);
const MOON_HALF_X = (MOON_MAX_X + 1) / 2;
const MOON_MID_X = (MOON_MAX_X - 1) / 2;

function moonInside(u: number, v: number): boolean {
  const x = u * MOON_HALF_X + MOON_MID_X;
  if (x * x + v * v > 1) return false;
  const dx = x - MOON_BITE_OFFSET;
  return dx * dx + v * v > MOON_BITE_RADIUS * MOON_BITE_RADIUS;
}

export const SHAPES: Shape[] = [
  { id: "heart", name: "Heart", category: "Basic", aspect: 1, inside: heartInside },
  { id: "circle", name: "Circle", category: "Basic", aspect: 1, inside: (u, v) => u * u + v * v <= 1 },
  { id: "square", name: "Square", category: "Basic", aspect: 1, inside: () => true },
  { id: "rectangle", name: "Rectangle", category: "Basic", aspect: 1.5, inside: () => true },
  { id: "oval", name: "Oval", category: "Basic", aspect: 1.6, inside: (u, v) => u * u + v * v <= 1 },
  { id: "diamond", name: "Diamond", category: "Basic", aspect: 1, inside: (u, v) => Math.abs(u) + Math.abs(v) <= 1 },
  { id: "star", name: "Star", category: "Decorative", aspect: 1, inside: (u, v) => inPolygon(u, v, STAR_POLY) },
  // Narrow at the top, full width at the bottom.
  { id: "triangle-up", name: "Triangle Up", category: "Basic", aspect: 1.1, inside: (u, v) => Math.abs(u) <= (v + 1) / 2 },
  { id: "triangle-down", name: "Triangle Down", category: "Basic", aspect: 1.1, inside: (u, v) => Math.abs(u) <= (1 - v) / 2 },
  { id: "moon", name: "Crescent Moon", category: "Decorative", aspect: 1, inside: moonInside },
  { id: "flower", name: "Flower", category: "Decorative", aspect: 1, inside: flowerInside },
  { id: "bow", name: "Bow", category: "Decorative", aspect: 1.4, inside: (u, v) => inPolygon(u, v, BOW_LEFT) || inPolygon(u, v, BOW_RIGHT) || (Math.abs(u) <= 0.17 && Math.abs(v) <= 0.3) },
  { id: "cross", name: "Cross", category: "Decorative", aspect: 1, inside: (u, v) => Math.abs(u) <= 0.34 || Math.abs(v) <= 0.34 },
  { id: "arrow", name: "Arrow", category: "Basic", aspect: 1.6, inside: (u, v) => inPolygon(u, v, ARROW_POLY) },
  { id: "hexagon", name: "Hexagon", category: "Basic", aspect: 1.15, inside: (u, v) => inPolygon(u, v, HEXAGON_POLY) },
];

export function getShapeById(id: string): Shape | undefined {
  return SHAPES.find((s) => s.id === id);
}

/**
 * Rasterise a shape at an exact pixel size.
 *
 * Every cell is supersampled and kept when at least half of it falls inside the
 * shape, which is what makes a small circle read as round instead of as a
 * square with the corners chipped off.
 *
 * Guarantees a non-empty result for any size >= 1: if the 50% rule selects
 * nothing (a thin shape at a tiny size), the threshold drops to "any coverage
 * at all" rather than handing back a blank stamp.
 */
export function renderShape(
  shape: Shape,
  width: number,
  height: number,
  fill: ShapeFill = "filled",
): boolean[][] {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));

  // Coverage per cell, computed once and thresholded twice if need be.
  const coverage: number[][] = [];
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  for (let y = 0; y < h; y++) {
    const row: number[] = [];
    for (let x = 0; x < w; x++) {
      let hits = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        const v = ((y + (sy + 0.5) / SUPERSAMPLE) / h) * 2 - 1;
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const u = ((x + (sx + 0.5) / SUPERSAMPLE) / w) * 2 - 1;
          if (shape.inside(u, v)) hits++;
        }
      }
      row.push(hits / samples);
    }
    coverage.push(row);
  }

  let pixels = coverage.map((row) => row.map((c) => c >= 0.5));
  if (!pixels.some((row) => row.some(Boolean))) {
    // Nothing survived — the shape is thinner than a pixel here. Keep anything
    // the shape touches at all so the user gets a stamp rather than silence.
    pixels = coverage.map((row) => row.map((c) => c > 0));
  }
  rescueEmptyLines(pixels, coverage);

  return fill === "outline" ? toOutline(pixels) : pixels;
}

/**
 * Turn on the best cell of any row or column the shape reaches but did not
 * fill, so the result always spans its whole bounding box.
 *
 * A triangle's apex, a star's points and a heart's tip are each a single
 * geometric point: the row containing one gets far under 50% coverage
 * everywhere, so the strict rule returns an empty row and the shape arrives
 * looking cropped — a 30-stitch triangle that is blank across its top. Only
 * lines with NO filled cell but some coverage are touched, so this can never
 * widen a shape, only stop it being clipped.
 */
function rescueEmptyLines(pixels: boolean[][], coverage: number[][]): void {
  const h = pixels.length;
  const w = pixels[0]?.length ?? 0;

  for (let y = 0; y < h; y++) {
    if (pixels[y].some(Boolean)) continue;
    let best = 0;
    for (let x = 0; x < w; x++) best = Math.max(best, coverage[y][x]);
    if (best <= 0) continue;
    for (let x = 0; x < w; x++) if (coverage[y][x] === best) pixels[y][x] = true;
  }

  for (let x = 0; x < w; x++) {
    let filled = false;
    let best = 0;
    for (let y = 0; y < h; y++) {
      if (pixels[y][x]) filled = true;
      best = Math.max(best, coverage[y][x]);
    }
    if (filled || best <= 0) continue;
    for (let y = 0; y < h; y++) if (coverage[y][x] === best) pixels[y][x] = true;
  }
}

/**
 * Keep only the filled cells that touch the outside, giving a 1-cell border.
 *
 * Edge-of-grid counts as outside, so a square outlines as a frame rather than
 * coming back solid.
 */
export function toOutline(pixels: boolean[][]): boolean[][] {
  const h = pixels.length;
  const w = pixels[0]?.length ?? 0;
  const out: boolean[][] = [];

  for (let y = 0; y < h; y++) {
    const row: boolean[] = [];
    for (let x = 0; x < w; x++) {
      if (!pixels[y][x]) {
        row.push(false);
        continue;
      }
      const edge =
        y === 0 || y === h - 1 || x === 0 || x === w - 1 ||
        !pixels[y - 1][x] || !pixels[y + 1][x] || !pixels[y][x - 1] || !pixels[y][x + 1];
      row.push(edge);
    }
    out.push(row);
  }
  return out;
}

/**
 * Default dimensions for a shape dropped onto a canvas of this size.
 *
 * Shapes used to default to a flat 20 stitches whatever the canvas was, so on
 * a 112x112 design every shape arrived as a stamp in the corner that had to be
 * scaled up by hand — and scaling up a 20px nearest-neighbour bitmap is what
 * made them look wrong in the first place.
 *
 * `fraction` of the smaller canvas dimension, clamped so the shape always fits
 * inside the canvas even at an extreme aspect ratio.
 */
export function defaultShapeSize(
  shape: Shape,
  gridWidth: number,
  gridHeight: number,
  fraction = 0.6,
): { width: number; height: number } {
  const gw = Math.max(1, Math.floor(gridWidth));
  const gh = Math.max(1, Math.floor(gridHeight));
  const target = Math.max(3, Math.round(Math.min(gw, gh) * fraction));

  let width = shape.aspect >= 1 ? target : Math.round(target * shape.aspect);
  let height = shape.aspect >= 1 ? Math.round(target / shape.aspect) : target;

  // Never arrive larger than the canvas.
  const scale = Math.min(1, gw / width, gh / height);
  width = Math.max(3, Math.min(gw, Math.round(width * scale)));
  height = Math.max(3, Math.min(gh, Math.round(height * scale)));

  return { width, height };
}

/** Convert boolean pixels to a DMC grid. */
export function shapeToGrid(pixels: boolean[][], dmcNumber: string): (string | null)[][] {
  return pixels.map((row) => row.map((filled) => (filled ? dmcNumber : null)));
}

/** Natural width / height for a shape. */
export function getShapeAspectRatio(shape: Shape): number {
  return shape.aspect;
}

/**
 * Nearest-neighbour resample of an arbitrary boolean bitmap.
 *
 * Retained because callers may hold a bitmap with no shape behind it (a stamp
 * lifted off the canvas, say). Prefer `renderShape` whenever the shape id is
 * known: this cannot add detail that is not already there, which is the whole
 * reason the built-in shapes stopped going through it.
 */
export function scaleShape(
  basePixels: boolean[][],
  targetWidth: number,
  targetHeight: number,
): boolean[][] {
  const srcHeight = basePixels.length;
  const srcWidth = basePixels[0]?.length || 0;
  if (srcWidth === 0 || srcHeight === 0) return [];

  const result: boolean[][] = [];
  for (let y = 0; y < targetHeight; y++) {
    const row: boolean[] = [];
    const srcY = Math.floor((y / targetHeight) * srcHeight);
    for (let x = 0; x < targetWidth; x++) {
      const srcX = Math.floor((x / targetWidth) * srcWidth);
      row.push(basePixels[srcY]?.[srcX] ?? false);
    }
    result.push(row);
  }
  return result;
}
