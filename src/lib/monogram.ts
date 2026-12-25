// Words and monograms set in the charted alphabets (alphabets.ts), and the
// frames that go around them.
//
// Everything is worked out in PARTS first (which stitches are letter, frame or
// accent) and colored last, so a frame can be a different thread from the
// letters. A frame is drawn around the letters it holds, never the other way
// round: letters are only ever a whole-number enlargement of their chart, so it
// is the frame that has to give.
//
// Pure and DOM-free.

import type { PixelGrid } from "./layer-import";
import { ALPHABETS, type Alphabet } from "./alphabets";
import { SIZES, enlarge } from "./chart-art";

export type Part = "letters" | "frame" | "accent";
export type PartGrid = (Part | null)[][];
export type PartColors = Record<Part, string>;

/** Longer than any canvas is wide. A pasted page must not freeze the preview. */
export const MAX_TEXT = 200;

export function getAlphabet(id: Alphabet["id"]): Alphabet {
  return ALPHABETS.find((a) => a.id === id) ?? ALPHABETS[0];
}

// What a phone types for the plain character that is charted.
const TYPED: Record<string, string> = {
  "\u2018": "'", "\u2019": "'", "\u201C": '"', "\u201D": '"',
  "\u2013": "-", "\u2014": "-", "\u2764": "\u2665", "\u00A0": " ",
};

/**
 * The charted character for a typed one: itself, its capital when the alphabet
 * has only capitals, or the letter without its accent. Null when there is none.
 */
export function chartedChar(alphabet: Alphabet, typed: string): { char: string; accentLost: boolean } | null {
  const plain = TYPED[typed] ?? typed;
  for (const char of [plain, plain.toUpperCase()]) {
    if (alphabet.glyphs[char]) return { char, accentLost: false };
  }
  const base = plain.normalize("NFD").replace(/\p{M}/gu, "");
  for (const char of [base, base.toUpperCase()]) {
    if (base !== plain && alphabet.glyphs[char]) return { char, accentLost: true };
  }
  return null;
}

/** What could not be charted as typed, so it can be said on the screen. */
export interface Unmatched {
  /** Left out: not in this alphabet. */
  missing: string[];
  /** Charted without its accent. */
  accents: string[];
}

/** One whole character per item, so an accent or an emoji is never split from its base. */
function characters(text: string): string[] {
  return [...text.normalize("NFC").replace(/\uFE0F/g, "")];
}

export interface Lettering extends Unmatched {
  parts: PartGrid;
}

const blank = (width: number, height: number): PartGrid =>
  Array.from({ length: height }, () => Array<Part | null>(width).fill(null));

function stamp(onto: PartGrid, parts: PartGrid, x: number, y: number) {
  parts.forEach((row, dy) => row.forEach((part, dx) => {
    if (part) onto[y + dy][x + dx] = part;
  }));
}

function letter(alphabet: Alphabet, char: string, size: number): PartGrid {
  const cells = alphabet.glyphs[char].map((row) => [...row].map((c): Part | null => (c === "#" ? "letters" : null)));
  return enlarge(cells, size, null);
}

/** Cut away bare rows and columns around the stitches. */
function trim(parts: PartGrid): PartGrid {
  const rows = parts.map((row, y) => (row.some(Boolean) ? y : -1)).filter((y) => y >= 0);
  if (rows.length === 0) return [];
  const used = parts[0].map((_, x) => x).filter((x) => parts.some((row) => row[x]));
  return parts
    .slice(rows[0], rows[rows.length - 1] + 1)
    .map((row) => row.slice(used[0], used[used.length - 1] + 1));
}

export interface LetteringOptions {
  text: string;
  alphabet: Alphabet;
  size: number;
  /** Extra stitches between letters, on top of the alphabet's own. */
  extraSpacing?: number;
}

/** Text in one alphabet. Every line is centered on the longest. */
export function letterText({ text, alphabet, size, extraSpacing = 0 }: LetteringOptions): Lettering {
  const missing = new Set<string>();
  const accents = new Set<string>();
  const gap = alphabet.spacing * size + extraSpacing;

  const lines = text.slice(0, MAX_TEXT).split("\n").map((line) => {
    const glyphs: { parts: PartGrid; x: number }[] = [];
    let x = 0;
    for (const typed of characters(line.trim())) {
      if (/\s/.test(typed)) {
        x += alphabet.space * size + extraSpacing;
        continue;
      }
      const found = chartedChar(alphabet, typed);
      if (!found) {
        missing.add(typed);
        continue;
      }
      if (found.accentLost) accents.add(typed);
      const parts = letter(alphabet, found.char, size);
      glyphs.push({ parts, x });
      x += parts[0].length + gap;
    }
    const last = glyphs[glyphs.length - 1];
    return { glyphs, width: last ? last.x + last.parts[0].length : 0 };
  });

  const width = Math.max(0, ...lines.map((l) => l.width));
  const hang = Math.max(...Object.values(alphabet.glyphs).map((g) => g.length)) * size;
  const pitch = hang + alphabet.lineGap * size;
  const parts = blank(width, pitch * lines.length);
  lines.forEach((line, i) => {
    const left = Math.floor((width - line.width) / 2);
    for (const g of line.glyphs) stamp(parts, g.parts, left + g.x, i * pitch);
  });
  return { parts: trim(parts), missing: [...missing], accents: [...accents] };
}

export type MonogramLayout = "single" | "two" | "three" | "traditional";

export interface LayoutInfo {
  id: MonogramLayout;
  name: string;
  /** The initials it takes, left to right as they are stitched. */
  initials: readonly { role: "first" | "middle" | "last"; label: string }[];
}

const FIRST = { role: "first", label: "First" } as const;
const MIDDLE = { role: "middle", label: "Middle" } as const;
const LAST = { role: "last", label: "Last" } as const;

export const MONOGRAM_LAYOUTS: readonly LayoutInfo[] = [
  { id: "traditional", name: "Traditional", initials: [FIRST, LAST, MIDDLE] },
  { id: "three", name: "Three equal", initials: [FIRST, MIDDLE, LAST] },
  { id: "two", name: "Two", initials: [FIRST, LAST] },
  { id: "single", name: "One", initials: [{ role: "first", label: "Initial" }] },
];

/** The sizes a layout can be stitched in: the traditional surname needs one size above the others. */
export function monogramSizes(layout: MonogramLayout): readonly number[] {
  return layout === "traditional" ? SIZES.slice(0, -1) : SIZES;
}

export interface MonogramOptions {
  layout: MonogramLayout;
  /** Left to right, as in the layout's `initials`. Empty ones are left out. */
  letters: readonly string[];
  alphabet: Alphabet;
  size: number;
  frame: FrameId;
}

export function monogram({ layout, letters, alphabet, size, frame }: MonogramOptions): Lettering {
  const missing: string[] = [];
  const accents: string[] = [];
  const larger = SIZES[SIZES.indexOf(size as (typeof SIZES)[number]) + 1] ?? size;

  const glyphs = letters.flatMap((typed, i) => {
    const char = characters(typed.trim())[0];
    if (!char) return [];
    const found = chartedChar(alphabet, char);
    if (!found) {
      missing.push(char);
      return [];
    }
    if (found.accentLost) accents.push(char);
    return [trim(letter(alphabet, found.char, layout === "traditional" && i === 1 ? larger : size))];
  });
  if (glyphs.length === 0) return { parts: [], missing, accents };

  const gap = 2 * size;
  const height = Math.max(...glyphs.map((g) => g.length));
  const width = glyphs.reduce((sum, g) => sum + g[0].length, gap * (glyphs.length - 1));
  const parts = blank(width, height);
  let x = 0;
  for (const g of glyphs) {
    stamp(parts, g, x, Math.floor((height - g.length) / 2));
    x += g[0].length + gap;
  }
  return { parts: addFrame(parts, frame), missing, accents };
}

export type FrameId = "none" | "circle" | "diamond" | "square" | "wreath";

export const FRAMES: readonly { id: FrameId; name: string; accent?: string }[] = [
  { id: "none", name: "None" },
  { id: "circle", name: "Circle" },
  { id: "diamond", name: "Diamond" },
  { id: "square", name: "Square" },
  { id: "wreath", name: "Wreath", accent: "Berries" },
];

/** Bare stitches between the letters and the frame. */
const FRAME_GAP = 3;

/**
 * Draw a frame around `inside`, centered on it exactly: the result is wider and
 * taller by an even number, so the two share one middle.
 */
export function addFrame(inside: PartGrid, frame: FrameId): PartGrid {
  const h = inside.length;
  const w = inside[0]?.length ?? 0;
  if (frame === "none" || w === 0) return inside;

  // How far the furthest stitch reaches from the middle, measured the way the
  // frame is: along the diagonal steps for a diamond, straight for the rest.
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const measure = frame === "diamond" ? (x: number, y: number) => Math.abs(x) + Math.abs(y) : Math.hypot;
  let reach = 0;
  inside.forEach((row, y) => row.forEach((part, x) => {
    if (part) reach = Math.max(reach, measure(Math.abs(x - cx) + 0.5, Math.abs(y - cy) + 0.5));
  }));

  if (frame === "square") return squareFrame(inside);

  const inner = reach + FRAME_GAP;
  const leaf = Math.min(11, Math.max(6, inner * 0.24));
  // Two lines for a circle or a diamond, one stitch apart; leaves for a wreath.
  const outer = frame === "wreath" ? inner + leaf : inner + 3;
  const padX = Math.max(0, Math.ceil(outer - cx));
  const padY = Math.max(0, Math.ceil(outer - cy));
  const out = blank(w + 2 * padX, h + 2 * padY);
  const mx = cx + padX;
  const my = cy + padY;

  if (frame === "wreath") {
    wreath(out, mx, my, inner + leaf / 2, leaf);
  } else {
    for (const radius of [outer, inner + 1]) {
      const within = (x: number, y: number) => measure(x - mx, y - my) < radius;
      out.forEach((row, y) => row.forEach((_, x) => {
        // On the line: inside, with a neighbor that isn't. One stitch thick.
        if (within(x, y) && !(within(x - 1, y) && within(x + 1, y) && within(x, y - 1) && within(x, y + 1))) {
          row[x] = "frame";
        }
      }));
    }
  }
  stamp(out, inside, padX, padY);
  // Bare rows come off top and bottom together, or the letters would no longer
  // be in the middle of what is placed.
  const bareRow = (y: number) => !out[y].some(Boolean);
  const bareColumn = (x: number) => !out.some((row) => row[x]);
  let top = 0;
  let side = 0;
  while (bareRow(top) && bareRow(out.length - 1 - top)) top++;
  while (bareColumn(side) && bareColumn(out[0].length - 1 - side)) side++;
  return out.slice(top, out.length - top).map((row) => row.slice(side, row.length - side));
}

/** A double line with its corners stepped in. */
function squareFrame(inside: PartGrid): PartGrid {
  const pad = FRAME_GAP + 3;
  const w = inside[0].length + 2 * pad;
  const h = inside.length + 2 * pad;
  const out = blank(w, h);
  const step = 3;
  for (const inset of [0, 2]) {
    const within = (x: number, y: number) => {
      const fromX = Math.min(x, w - 1 - x) - inset;
      const fromY = Math.min(y, h - 1 - y) - inset;
      return fromX >= 0 && fromY >= 0 && (fromX >= step || fromY >= step);
    };
    out.forEach((row, y) => row.forEach((_, x) => {
      if (within(x, y) && !(within(x - 1, y) && within(x + 1, y) && within(x, y - 1) && within(x, y + 1))) row[x] = "frame";
    }));
  }
  stamp(out, inside, pad, pad);
  return out;
}

/** Leaves climbing both sides from the bottom, with berries between. Its two halves mirror each other. */
function wreath(out: PartGrid, mx: number, my: number, radius: number, leaf: number) {
  const right = Math.ceil(mx);
  const width = out[0].length;
  const set = (x: number, y: number, part: Part) => {
    if (y < 0 || y >= out.length || x < right || x >= width) return;
    out[y][x] = part;
    out[y][width - 1 - x] = part;
  };
  // Along the right half, from the bottom (0) to the top (pi).
  const at = (angle: number, r = radius) => ({ x: mx + r * Math.sin(angle), y: my + r * Math.cos(angle) });

  // The two sides stop short of each other, so the top stays open.
  const climb = Math.PI - (leaf * 0.72) / radius;
  const steps = Math.max(4, Math.round((climb * radius) / (leaf * 0.95)));
  const turn = climb / steps;
  for (let i = 0; i < steps; i++) {
    const from = (i + 0.3) * turn;
    for (const side of [1, -1]) {
      // A leaf leaves the ring at an angle, pointing on up it.
      const base = at(from);
      const lean = from + Math.PI / 2 + side * 0.62;
      const dir = { x: Math.sin(lean), y: Math.cos(lean) };
      const length = leaf * 0.86;
      const thick = leaf * 0.21;
      const mid = { x: base.x + (dir.x * length) / 2, y: base.y + (dir.y * length) / 2 };
      const box = Math.ceil(length);
      for (let y = Math.floor(mid.y - box); y <= mid.y + box; y++) {
        for (let x = Math.floor(mid.x - box); x <= mid.x + box; x++) {
          const dx = x - mid.x;
          const dy = y - mid.y;
          const along = (dx * dir.x + dy * dir.y) / (length / 2);
          const across = (dx * dir.y - dy * dir.x) / thick;
          if (along * along + across * across <= 1) set(x, y, "frame");
        }
      }
    }
  }
  for (let i = 1; i < steps; i += 2) {
    const p = at((i + 0.14) * turn, radius + (i % 4 === 1 ? 1 : -1) * leaf * 0.36);
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) set(x + dx, y + dy, "accent");
  }
}

/** The stitches, each part in its own thread. */
export function colorParts(parts: PartGrid, colors: PartColors): PixelGrid {
  return parts.map((row) => row.map((part) => (part ? colors[part] : null)));
}
