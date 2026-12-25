// Borders that fit any canvas.
//
// A border is a corner, a repeat, and the one column that joins repeats (the
// link). Only the links stretch: a side is filled with whole repeats and the
// stitches left over are shared among the links between them, the same from both
// ends, so a repeat is never cut and every corner meets the same way. Along one
// side no two links differ by more than a stitch. When an odd number of repeats
// leaves an odd stitch over, it goes in the middle of the middle one, where it
// can't put the two halves out of step.
//
// It works because each repeat is its own mirror image and each corner is
// mirrored across its diagonal. A border without that symmetry (a rope, a
// running wave) can't be added here: it has no way to turn all four corners
// alike. borders.test.ts checks it.
//
// Pure and DOM-free. Every border was drawn for this app.

import type { PixelGrid } from "./layer-import";
import { chart, enlarge, type Chart, type ChartColors } from "./chart-art";

export interface Border {
  id: string;
  name: string;
  colors: ChartColors;
  /** Top left, square, mirrored across its diagonal. Its rows line up with the repeat's. */
  corner: Chart;
  /**
   * What repeats along the top, outer edge first; mirrored left to right. With
   * more than one they take turns, counted from both ends. Empty for a plain line.
   */
  repeats: readonly Chart[];
  /** The column between repeats, top to bottom. */
  link: string;
  /** How many links wide the space between two repeats should be, when there is a choice. */
  gap: number;
  /** Enlarge as plain blocks: smoothing would round every check into a dot. */
  blocks?: boolean;
}

export const BORDERS: readonly Border[] = [
  {
    id: "double-line",
    name: "Double line",
    colors: { a: "336" },
    corner: chart(`
      aaaa
      a...
      a.aa
      a.a.
    `),
    repeats: [],
    link: "a.a.",
    gap: 1,
  },
  {
    id: "checks",
    name: "Checks",
    colors: { a: "798" },
    corner: chart(`
      aa..
      aa..
      ..aa
      ..aa
    `),
    repeats: [chart(`
      ..
      ..
      aa
      aa
    `)],
    link: "aa..",
    gap: 2,
    blocks: true,
  },
  {
    id: "scallops",
    name: "Scallops",
    colors: { a: "3687", b: "3689" },
    corner: chart(`
      aaaaaa
      abbbba
      abbbba
      abbaa.
      abba..
      aaa...
    `),
    repeats: [chart(`
      aaaaaaaaa
      abbbbbbba
      abbb.bbba
      .abbbbba.
      ..aaaaa..
    `)],
    link: "aa....",
    gap: 1,
  },
  {
    id: "zigzag",
    name: "Zigzag",
    colors: { a: "3814", b: "740" },
    corner: chart(`
      ...a..
      ..a.a.
      .a...a
      a.....
      .a....
      ..a..b
    `),
    repeats: [chart(`
      ..a..
      .a.a.
      a.b.a
      .b.b.
      b...b
      .....
    `)],
    link: "...a.b",
    gap: 1,
  },
  {
    id: "meander",
    name: "Meander",
    colors: { a: "336", b: "783" },
    corner: chart(`
      bbb...
      bbb...
      bbb...
      ......
      ......
      .....a
    `),
    repeats: [chart(`
      aaaaaaa
      a.....a
      a.bbb.a
      a.bbb.a
      a.....a
      a.....a
    `)],
    link: ".....a",
    gap: 3,
  },
  {
    id: "beads",
    name: "Beads",
    colors: { a: "783", b: "321" },
    corner: chart(`
      .bbb.
      bbbbb
      bbbbb
      bbbbb
      .bbb.
    `),
    repeats: [chart(`
      .....
      .bbb.
      .bbb.
      .bbb.
      .....
    `)],
    link: "..a..",
    gap: 3,
  },
  {
    id: "diamonds",
    name: "Diamonds",
    colors: { a: "501", b: "783" },
    corner: chart(`
      aaaaaaa
      a.....a
      a.bbb.a
      a.bbb.a
      a.bbb.a
      a.....a
      aaaaaaa
    `),
    repeats: [chart(`
      ...a...
      ..a.a..
      .a.b.a.
      a.bbb.a
      .a.b.a.
      ..a.a..
      ...a...
    `)],
    link: "...a...",
    gap: 2,
  },
  {
    id: "hearts",
    name: "Hearts",
    colors: { a: "321", b: "894" },
    corner: chart(`
      ..aaa..
      .aaaaa.
      aabbbaa
      aabbbaa
      aabbbaa
      .aaaaa.
      ..aaa..
    `),
    repeats: [chart(`
      .aa.aa.
      aaaaaaa
      aaaaaaa
      .aaaaa.
      ..aaa..
      ...a...
      .......
    `), chart(`
      .bb.bb.
      bbbbbbb
      bbbbbbb
      .bbbbb.
      ..bbb..
      ...b...
      .......
    `)],
    link: ".......",
    gap: 3,
  },
  {
    id: "daisies",
    name: "Daisies",
    colors: { a: "3326", c: "743", g: "988" },
    corner: chart(`
      ..aaa..
      ..aaa..
      aaacaaa
      aacccaa
      aaacaaa
      ..aaa..
      ..aaa..
    `),
    repeats: [chart(`
      .......
      gg...gg
      .gg.gg.
      ggggggg
      .gg.gg.
      gg...gg
      .......
    `), chart(`
      ..aaa..
      ..aaa..
      aaacaaa
      aacccaa
      aaacaaa
      ..aaa..
      ..aaa..
    `)],
    link: "...g...",
    gap: 2,
  },
  {
    id: "berry-vine",
    name: "Berry vine",
    colors: { g: "367", b: "498" },
    corner: chart(`
      .bb....
      bbbb...
      bbbb...
      .bbg...
      ....ggg
      ....g..
      ....g..
    `),
    repeats: [chart(`
      gg.....gg
      ggg.b.ggg
      .ggbbbgg.
      ...gbg...
      ggggggggg
      ...ggg...
      ....g....
    `)],
    link: "....g..",
    gap: 3,
  },
  {
    id: "waves",
    name: "Waves",
    colors: { b: "798", m: "799", l: "3325" },
    corner: chart(`
      bbbbbb
      bbbbbm
      bbbbml
      bbbml.
      bbml..
      bml...
    `),
    repeats: [chart(`
      bbbbbbbbbbb
      mbbbbbbbbbm
      lmbbbbbbbml
      .lmmbbbmml.
      ..llmmmll..
      ....lll....
    `)],
    link: "bml...",
    gap: 1,
  },
  {
    id: "bunting",
    name: "Bunting",
    colors: { k: "414", a: "321", b: "743", c: "996" },
    corner: chart(`
      kkkkkk
      k.....
      k.....
      k.....
      k.....
      k.....
    `),
    repeats: [
      chart(`
        kkkkkkkkk
        .aaaaaaa.
        .aaaaaaa.
        ..aaaaa..
        ...aaa...
        ....a....
      `),
      chart(`
        kkkkkkkkk
        .bbbbbbb.
        .bbbbbbb.
        ..bbbbb..
        ...bbb...
        ....b....
      `),
      chart(`
        kkkkkkkkk
        .ccccccc.
        .ccccccc.
        ..ccccc..
        ...ccc...
        ....c....
      `),
    ],
    link: "k.....",
    gap: 1,
  },
  {
    id: "bows",
    name: "Bows",
    colors: { p: "957", d: "309" },
    corner: chart(`
      .......
      .ddd...
      .dddppp
      .ddd...
      ..p....
      ..p....
      ..p....
    `),
    repeats: [chart(`
      ppp.....ppp
      p.ppp.ppp.p
      p...ddd...p
      p.ppp.ppp.p
      ppp.p.p.ppp
      ...p...p...
      ..p.....p..
    `)],
    link: "..p....",
    gap: 4,
  },
  {
    id: "holly",
    name: "Holly",
    colors: { g: "910", d: "699", r: "666", y: "783" },
    corner: chart(`
      .rrr.
      rrrrr
      rrrrr
      rrrrr
      .rrr.
    `),
    repeats: [chart(`
      g..g.....g..g
      ggggg.r.ggggg
      .gddgrrrgddg.
      ggggg.r.ggggg
      g..g.....g..g
    `)],
    link: "..y..",
    gap: 3,
  },
];

export interface SidePlan {
  /** The width of each link space, one more than there are repeats, the same read from either end. */
  spaces: number[];
  /** The middle repeat is one stitch wider than the rest. */
  widerMiddle: boolean;
}

/** How a side of `length` is filled: whole repeats, with links at least `least` wide between them. */
export function planSide(length: number, repeat: number, gap: number, least: number): SidePlan {
  const leftFor = (count: number) => {
    const left = length - count * repeat;
    return count % 2 === 1 && left % 2 === 1 ? left - 1 : left;
  };
  let count = 0;
  let miss = Math.abs(length - gap);
  for (let n = 1; repeat > 0 && leftFor(n) >= (n + 1) * least; n++) {
    const off = Math.abs(leftFor(n) / (n + 1) - gap);
    if (off <= miss) {
      count = n;
      miss = off;
    }
  }

  const spaces = count + 1;
  const left = leftFor(count);
  const each = Math.floor(left / spaces);
  let extra = left - each * spaces;
  const out = Array<number>(spaces).fill(each);
  if (extra % 2 === 1) {
    // Only with an even number of repeats, so there is a middle space to take it.
    out[(spaces - 1) / 2]++;
    extra--;
  }
  const half = Math.floor(spaces / 2);
  for (let k = 0; k < extra / 2; k++) {
    const i = Math.floor(((k + 0.5) * half) / (extra / 2));
    out[i]++;
    out[spaces - 1 - i]++;
  }
  return { spaces: out, widerMiddle: left !== length - count * repeat };
}

/** The smallest side a border can go around. */
export function borderMinimum(border: Border, size: number): number {
  return 2 * border.corner.length * size;
}

const cells = (rows: Chart) => rows.map((row) => [...row]);
const turned = (g: string[][]) => g[0].map((_, x) => g.map((row) => row[x]));

function grow(g: string[][], size: number, blocks?: boolean): string[][] {
  if (!blocks) return enlarge(g, size, ".");
  const each = Array.from({ length: size });
  return g.flatMap((row) => each.map(() => row.flatMap((c) => each.map(() => c))));
}

/** A repeat enlarged as it will sit, with a link either side of it, so its ends stay flush with them. */
function enlargeRepeat(rows: Chart, link: string, size: number, blocks?: boolean): string[][] {
  const wide = grow(cells(rows).map((row, y) => [link[y], ...row, link[y]]), size, blocks);
  return wide.map((row) => row.slice(size, row.length - size));
}

function enlargeCorner(rows: Chart, link: string, size: number, blocks?: boolean): string[][] {
  const next = cells(rows).map((row, y) => [...row, link[y] ?? "."]);
  next.push([...rows.map((_, x) => link[x] ?? "."), "."]);
  return grow(next, size, blocks).slice(0, rows.length * size).map((row) => row.slice(0, rows.length * size));
}

/** The top side between its corners. */
function side(border: Border, length: number, size: number): string[][] {
  const link = padded(border);
  const repeats = border.repeats.map((r) => enlargeRepeat(padRows(r, link.length), link, size, border.blocks));
  const { spaces, widerMiddle } = planSide(length, repeats[0]?.[0].length ?? 0, border.gap * size, size);
  const rows: string[][] = Array.from({ length: link.length * size }, () => []);
  spaces.forEach((space, i) => {
    rows.forEach((row, y) => {
      for (let k = 0; k < space; k++) row.push(link[Math.floor(y / size)]);
    });
    if (i < spaces.length - 1) {
      const repeat = repeats[Math.min(i, spaces.length - 2 - i) % repeats.length];
      const middle = Math.floor(repeat[0].length / 2);
      const wider = widerMiddle && i === (spaces.length - 2) / 2;
      rows.forEach((row, y) => {
        row.push(...repeat[y].slice(0, middle), ...(wider ? [repeat[y][middle]] : []), ...repeat[y].slice(middle));
      });
    }
  });
  return rows;
}

const padded = (border: Border) => border.link.padEnd(border.corner.length, ".");
const padRows = (rows: Chart, height: number): Chart =>
  [...rows, ...Array<string>(Math.max(0, height - rows.length)).fill(".".repeat(rows[0].length))];

/**
 * The border at exactly `width` x `height`, as chart characters. Null when the
 * corners alone don't fit.
 */
export function borderChart(border: Border, width: number, height: number, size = 1): string[][] | null {
  if (Math.min(width, height) < borderMinimum(border, size)) return null;
  const out = Array.from({ length: height }, () => Array<string>(width).fill("."));
  // Written once, it lands in all four quarters or on both facing sides.
  const put = (x: number, y: number, c: string) => {
    if (c === ".") return;
    for (const ty of [y, height - 1 - y]) for (const tx of [x, width - 1 - x]) out[ty][tx] = c;
  };
  const corner = enlargeCorner(border.corner, padded(border), size, border.blocks);
  const c = corner.length;
  corner.forEach((row, y) => row.forEach((k, x) => put(x, y, k)));
  side(border, width - 2 * c, size).forEach((row, y) => row.forEach((k, x) => put(c + x, y, k)));
  turned(side(border, height - 2 * c, size)).forEach((row, y) => row.forEach((k, x) => put(x, c + y, k)));
  return out;
}

export function borderGrid(
  border: Border,
  width: number,
  height: number,
  size: number,
  colors: ChartColors = border.colors,
): PixelGrid | null {
  return borderChart(border, width, height, size)?.map((row) => row.map((c) => (c === "." ? null : colors[c]))) ?? null;
}
