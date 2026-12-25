// The small shared parts of everything charted by hand: letters, motifs and
// borders. A chart is rows of text, one character per stitch, "." for bare
// canvas, so it can be read and corrected in the file it lives in.
//
// Pure and DOM-free. Colors are DMC numbers, as everywhere else.

import type { PixelGrid } from "./layer-import";

/** One character per stitch; "." is bare canvas. */
export type Chart = readonly string[];
/** Which thread each chart character is stitched in. */
export type ChartColors = Readonly<Record<string, string>>;

/** Charts and letters are enlarged by whole numbers only, and only by ones `enlarge` can smooth. */
export const SIZES = [1, 2, 3, 4, 6] as const;

/** Read a chart drawn in a template string: outer blank lines and indentation go. */
export function chart(text: string): Chart {
  return text.trim().split("\n").map((line) => line.trim());
}

/**
 * Read a sheet of charts drawn side by side, separated by spaces, keyed by
 * `keys` in order. It is how the alphabets are written: a row of letters can be
 * compared with its neighbors, which one letter per block can't.
 */
export function sheet(keys: string, text: string): Record<string, Chart> {
  const rows = chart(text).map((line) => line.split(/\s+/));
  return Object.fromEntries([...keys].map((key, i) => [key, rows.map((row) => row[i])]));
}

export function chartSize(rows: Chart): { width: number; height: number } {
  return { width: rows[0]?.length ?? 0, height: rows.length };
}

/** The chart as stitches. */
export function chartToGrid(rows: Chart, colors: ChartColors): PixelGrid {
  return rows.map((row) => [...row].map((c) => (c === "." ? null : colors[c])));
}

type Cells<T> = readonly (readonly T[])[];

// The two classic pixel-art rules (Scale2x and Scale3x): a corner of an
// enlarged stitch takes its neighbors' color when the two beside that corner
// agree, so a diagonal stays a diagonal instead of becoming a staircase of
// blocks. Every color in the result was in the chart.
function scale2<T>(g: Cells<T>, bare: T): T[][] {
  const at = (x: number, y: number) => g[y]?.[x] ?? bare;
  const out: T[][] = [];
  g.forEach((row, y) => {
    const a: T[] = [];
    const b: T[] = [];
    row.forEach((e, x) => {
      const up = at(x, y - 1), down = at(x, y + 1), left = at(x - 1, y), right = at(x + 1, y);
      const edge = up !== down && left !== right;
      a.push(edge && left === up ? left : e, edge && up === right ? right : e);
      b.push(edge && left === down ? left : e, edge && down === right ? right : e);
    });
    out.push(a, b);
  });
  return out;
}

function scale3<T>(g: Cells<T>, bare: T): T[][] {
  const at = (x: number, y: number) => g[y]?.[x] ?? bare;
  const out: T[][] = [];
  g.forEach((row, y) => {
    const lines: T[][] = [[], [], []];
    row.forEach((e, x) => {
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1);
      const d = at(x - 1, y), f = at(x + 1, y);
      const i = at(x - 1, y + 1), h = at(x, y + 1), k = at(x + 1, y + 1);
      const edge = b !== h && d !== f;
      lines[0].push(
        edge && d === b ? d : e,
        edge && ((d === b && e !== c) || (b === f && e !== a)) ? b : e,
        edge && b === f ? f : e,
      );
      lines[1].push(
        edge && ((d === b && e !== i) || (d === h && e !== a)) ? d : e,
        e,
        edge && ((b === f && e !== k) || (h === f && e !== c)) ? f : e,
      );
      lines[2].push(
        edge && d === h ? d : e,
        edge && ((d === h && e !== k) || (h === f && e !== i)) ? h : e,
        edge && h === f ? f : e,
      );
    });
    out.push(...lines);
  });
  return out;
}

/** Enlarge by one of SIZES, keeping curves and diagonals smooth. */
export function enlarge<T>(grid: Cells<T>, size: number, bare: T): T[][] {
  let out = grid.map((row) => [...row]);
  let left = size;
  while (left > 1) {
    if (left % 2 === 0) {
      out = scale2(out, bare);
      left /= 2;
    } else if (left % 3 === 0) {
      out = scale3(out, bare);
      left /= 3;
    } else {
      throw new Error(`No size ${size}: use one of ${SIZES.join(", ")}`);
    }
  }
  return out;
}
