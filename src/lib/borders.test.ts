import { describe, expect, it } from "vitest";
import { BORDERS, borderChart, borderMinimum, planSide } from "./borders";
import { SIZES } from "./chart-art";
import { getDmcColorByNumber } from "./dmc-pearl-cotton";
import { DEFAULT_THREAD, isSoldIn } from "./threads";

describe.each(BORDERS)("$name", (border) => {
  it("is drawn so it can turn a corner", () => {
    const c = border.corner.length;
    border.corner.forEach((row, y) => {
      expect(row.length).toBe(c);
      [...row].forEach((k, x) => expect(k, `${x},${y}`).toBe(border.corner[x][y]));
    });
    expect(border.link.length).toBeLessThanOrEqual(c);
    for (const repeat of border.repeats) {
      expect(repeat.length).toBeLessThanOrEqual(c);
      for (const row of repeat) {
        expect(row.length).toBe(border.repeats[0][0].length);
        expect([...row].reverse().join("")).toBe(row);
      }
    }
  });

  it("uses exactly the colors it names, all real and all sold in the usual thread", () => {
    const used = [...border.corner, ...border.repeats.flat(), border.link].join("").replaceAll(".", "");
    expect(new Set(used)).toEqual(new Set(Object.keys(border.colors)));
    for (const dmc of Object.values(border.colors)) {
      expect(getDmcColorByNumber(dmc), dmc).toBeDefined();
      expect(isSoldIn(DEFAULT_THREAD, dmc), dmc).toBe(true);
    }
  });

  it("fits every canvas exactly, with four corners alike", () => {
    for (const size of SIZES) {
      const least = borderMinimum(border, size);
      const lengths = [0, 1, 2, 3, 4, 5, 7, 8, 11, 16, 17, 30, 41, 58].map((n) => least + n).concat([72, 112, 113, 180, 251]);
      for (const width of lengths) {
        for (const height of [width, width + 1, 90, 135]) {
          const g = borderChart(border, width, height, size);
          if (Math.min(width, height) < least) {
            expect(g).toBeNull();
            continue;
          }
          const at = `${width}x${height} size ${size}`;
          expect(g!.length, at).toBe(height);
          expect(g!.every((row) => row.length === width), at).toBe(true);
          // Mirrored both ways, so all four corners are one corner.
          expect(g!.every((row, y) => row.join("") === g![height - 1 - y].join("")), at).toBe(true);
          expect(g!.every((row) => row.join("") === [...row].reverse().join("")), at).toBe(true);
          // And mirrored across the diagonal where two sides meet.
          const c = border.corner.length * size;
          for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) if (g![y][x] !== g![x][y]) expect.fail(`${at} at ${x},${y}`);
          if (width === height && !g!.every((row, y) => row.every((k, x) => k === g![x][y]))) expect.fail(`${at}: sides differ`);
        }
      }
    }
  }, 30_000);

  it("repeats whole, never cut", () => {
    if (border.repeats.length === 0) return;
    const c = border.corner.length;
    const unit = border.repeats[0][0].length;
    for (let length = 0; length <= 150; length++) {
      const top = borderChart(border, 2 * c + length, 2 * c, 1)!.slice(0, c);
      const { spaces, widerMiddle } = planSide(length, unit, border.gap, 1);
      let x = c;
      spaces.forEach((space, i) => {
        x += space;
        if (i === spaces.length - 1) return;
        const repeat = border.repeats[Math.min(i, spaces.length - 2 - i) % border.repeats.length];
        const wider = widerMiddle && i === (spaces.length - 2) / 2 ? 1 : 0;
        const half = Math.floor(unit / 2);
        repeat.forEach((row, y) => {
          expect(top[y].slice(x, x + half).join("")).toBe(row.slice(0, half));
          expect(top[y].slice(x + half + wider, x + unit + wider).join("")).toBe(row.slice(half));
        });
        x += unit + wider;
      });
      expect(x).toBe(c + length);
    }
  });
});

describe("planSide", () => {
  it("fills any length exactly, the same from both ends, to within a stitch", () => {
    for (let repeat = 1; repeat <= 14; repeat++) {
      for (let gap = 1; gap <= 4; gap++) {
        for (let length = 0; length <= 260; length++) {
          const { spaces, widerMiddle } = planSide(length, repeat, gap, 1);
          const total = spaces.reduce((a, b) => a + b, 0) + (spaces.length - 1) * repeat + (widerMiddle ? 1 : 0);
          if (total !== length) expect.fail(`${length} by ${repeat}: ${total}`);
          if (spaces.join() !== [...spaces].reverse().join()) expect.fail(`${length} by ${repeat}: ${spaces}`);
          if (Math.max(...spaces) - Math.min(...spaces) > 1) expect.fail(`${length} by ${repeat}: ${spaces}`);
          if (widerMiddle && spaces.length % 2 === 1) expect.fail(`${length} by ${repeat}: no middle repeat`);
        }
      }
    }
  });
});
