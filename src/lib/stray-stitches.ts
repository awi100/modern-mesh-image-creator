/**
 * Stray stitches: the one- and two-stitch specks a photo leaves behind.
 *
 * Each one is a thread change for a mark nobody will see. This finds them and
 * folds each into the closest-looking color it touches.
 *
 * A group is stitches of one color joined side to side OR corner to corner.
 * Counting corners is what keeps a diagonal line, a curve or a letter in one
 * piece, too big to be a stray. What remains is judged by how much it shows:
 *
 *   visibility = color distance to the closest neighbor x sqrt(stitches)
 *
 * A pale speck in a pale sky is a stray. One white stitch in a dark eye is far
 * from everything it touches, so it is the highlight and stays. A bigger group
 * has to be closer in color to be folded in, and three or more stitches in a
 * straight line count for more, being a whisker or a stroke rather than noise.
 *
 * Bare canvas is never filled in. A pale speck lying on bare canvas is folded
 * into the canvas, that is, taken out.
 */
import { deltaE76, getDmcColorByNumber } from "./dmc-pearl-cotton";
import type { PixelGrid } from "./color-utils";

export type StrayLevel = "off" | "light" | "strong";

/** Largest group looked at, and how visible it may be and still go. */
export const STRAY_RULES: Record<Exclude<StrayLevel, "off">, { maxSize: number; maxVisibility: number }> = {
  light: { maxSize: 2, maxVisibility: 25 },
  strong: { maxSize: 6, maxVisibility: 36 },
};
const LINE_WEIGHT = 1.6;
/** Folding can leave a new small group behind, so it is looked at again. */
const MAX_PASSES = 6;

type Lab = { l: number; a: number; b: number };
/** Unstitched canvas, near white. */
const CANVAS_LAB: Lab = { l: 95, a: 0, b: 4 };

export interface StrayChange {
  x: number;
  y: number;
  /** The new color; null takes the stitch out. */
  to: string | null;
}

export interface StrayResult {
  grid: PixelGrid;
  changes: StrayChange[];
}

/** Joins equal neighbors, corners included. Cells of group g are cells[start[g]] up to start[g + 1]. */
function findGroups(colors: Int32Array, width: number, height: number) {
  const total = colors.length;
  const groupOf = new Int32Array(total).fill(-1);
  const cells = new Int32Array(total);
  const start: number[] = [];
  let filled = 0;
  for (let seed = 0; seed < total; seed++) {
    if (groupOf[seed] >= 0) continue;
    const group = start.length;
    start.push(filled);
    groupOf[seed] = group;
    cells[filled++] = seed;
    for (let read = filled - 1; read < filled; read++) {
      const cell = cells[read];
      const x = cell % width;
      const y = (cell - x) / width;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (groupOf[next] < 0 && colors[next] === colors[seed]) {
            groupOf[next] = group;
            cells[filled++] = next;
          }
        }
      }
    }
  }
  start.push(filled);
  return { groupOf, cells, start };
}

/** Three or more stitches in one row, one column or one diagonal. */
function isLine(cells: Int32Array, from: number, to: number, width: number): boolean {
  if (to - from < 3) return false;
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
  const sums = new Set<number>(), differences = new Set<number>();
  for (let i = from; i < to; i++) {
    const x = cells[i] % width;
    const y = (cells[i] - x) / width;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    sums.add(x + y); differences.add(x - y);
  }
  return minX === maxX || minY === maxY || sums.size === 1 || differences.size === 1;
}

/**
 * Fold stray stitches into their surroundings. `canChange` limits it to a
 * selection: a group is only touched when every stitch in it may be changed.
 */
export function cleanStrays(
  grid: PixelGrid,
  level: StrayLevel,
  canChange?: (x: number, y: number) => boolean,
): StrayResult {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  if (level === "off" || !width) return { grid, changes: [] };
  const { maxSize, maxVisibility } = STRAY_RULES[level];

  // Colors as small numbers; 0 is bare canvas.
  const codes: (string | null)[] = [null];
  const labs: (Lab | null)[] = [CANVAS_LAB];
  const ids = new Map<string, number>();
  const colors = new Int32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const code = grid[y][x];
      if (!code) continue;
      let id = ids.get(code);
      if (id === undefined) {
        id = codes.length;
        ids.set(code, id);
        codes.push(code);
        labs.push(getDmcColorByNumber(code)?.lab ?? null);
      }
      colors[y * width + x] = id;
    }
  }
  const original = colors.slice();
  const count = codes.length;
  const distances = new Float64Array(count * count).fill(-1);
  const distance = (a: number, b: number) => {
    const at = a * count + b;
    if (distances[at] < 0) {
      const from = labs[a], to = labs[b];
      distances[at] = from && to ? deltaE76(from, to) : Infinity;
    }
    return distances[at];
  };

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const { groupOf, cells, start } = findGroups(colors, width, height);
    const sizeOf = (g: number) => start[g + 1] - start[g];
    const folds: [group: number, color: number][] = [];

    for (let g = 0; g < start.length - 1; g++) {
      const size = sizeOf(g);
      const color = colors[cells[start[g]]];
      if (size > maxSize || color === 0) continue;

      const contact = new Map<number, number>();
      let bare = 0;
      let all = 0;
      let allowed = true;
      for (let i = start[g]; i < start[g + 1]; i++) {
        const cell = cells[i];
        const x = cell % width;
        const y = (cell - x) / width;
        if (canChange && !canChange(x, y)) allowed = false;
        for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
          for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
            const next = ny * width + nx;
            const other = groupOf[next];
            if (other === g) continue;
            const weight = nx === x || ny === y ? 2 : 1;
            all += weight;
            const otherColor = colors[next];
            if (otherColor === 0) {
              bare += weight;
            } else if (sizeOf(other) > size || (sizeOf(other) === size && other < g)) {
              // Only into something bigger (or, between equals, one way), so
              // two specks side by side can't simply trade colors.
              contact.set(otherColor, (contact.get(otherColor) ?? 0) + weight);
            }
          }
        }
      }
      if (!allowed) continue;
      // Into the canvas only for a speck lying on it, never to widen a hole.
      if (bare * 2 > all) contact.set(0, bare);

      let best = -1;
      let bestDistance = Infinity;
      for (const [candidate, touching] of contact) {
        // From the colors it began as, not only the one a pass has given it:
        // several small steps must not carry a letter's dot into the background.
        let d = distance(color, candidate);
        for (let i = start[g]; i < start[g + 1]; i++) d = Math.max(d, distance(original[cells[i]], candidate));
        if (d < bestDistance || (d === bestDistance && touching > (contact.get(best) ?? 0))) {
          best = candidate;
          bestDistance = d;
        }
      }
      if (best < 0) continue;
      const weight = isLine(cells, start[g], start[g + 1], width) ? LINE_WEIGHT : 1;
      if (bestDistance * Math.sqrt(size) * weight <= maxVisibility) folds.push([g, best]);
    }

    if (!folds.length) break;
    for (const [g, color] of folds) {
      for (let i = start[g]; i < start[g + 1]; i++) colors[cells[i]] = color;
    }
  }

  const changes: StrayChange[] = [];
  const next = grid.map((row, y) => {
    let copy = row;
    for (let x = 0; x < width; x++) {
      const cell = y * width + x;
      if (colors[cell] === original[cell]) continue;
      if (copy === row) copy = [...row];
      copy[x] = codes[colors[cell]];
      changes.push({ x, y, to: copy[x] });
    }
    return copy;
  });
  return { grid: changes.length ? next : grid, changes };
}

interface CleanableLayer {
  grid: PixelGrid;
  visible: boolean;
  locked: boolean;
}

/** The layer whose stitch shows at (x, y), or -1. */
function topLayer(layers: readonly CleanableLayer[], x: number, y: number): number {
  for (let i = layers.length - 1; i >= 0; i--) {
    if (layers[i].visible && layers[i].grid[y]?.[x]) return i;
  }
  return -1;
}

/** Strays in the picture as it shows, leaving out any that sit on a locked layer. */
export function findLayerStrays(
  layers: readonly CleanableLayer[],
  composite: PixelGrid,
  level: StrayLevel,
  selection: boolean[][] | null,
): StrayChange[] {
  const anyLocked = layers.some((l) => l.visible && l.locked);
  return cleanStrays(composite, level, (x, y) => {
    if (selection && !selection[y]?.[x]) return false;
    // A stitch taken out must not uncover one below it on a locked layer.
    return !anyLocked || !layers.some((l) => l.visible && l.locked && l.grid[y]?.[x]);
  }).changes;
}

/** Write the changes into the layers they show on. Layers with none are returned as they are. */
export function applyStrayChanges<L extends CleanableLayer>(layers: readonly L[], changes: readonly StrayChange[]): L[] {
  const next = [...layers];
  const copied = new Map<number, PixelGrid>();
  const write = (index: number, { x, y, to }: StrayChange) => {
    let grid = copied.get(index);
    if (!grid) {
      grid = next[index].grid.map((row) => [...row]);
      copied.set(index, grid);
      next[index] = { ...next[index], grid };
    }
    grid[y][x] = to;
  };
  for (const change of changes) {
    if (change.to === null) {
      next.forEach((layer, i) => layer.visible && layer.grid[change.y]?.[change.x] && write(i, change));
    } else {
      const top = topLayer(layers, change.x, change.y);
      if (top >= 0) write(top, change);
    }
  }
  return next;
}
