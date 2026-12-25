import { describe, expect, it } from "vitest";
import { applyStrayChanges, cleanStrays, findLayerStrays } from "./stray-stitches";
import type { PixelGrid } from "./color-utils";

// One letter per thread, so a picture reads as a picture.
const THREADS: Record<string, string | null> = {
  ".": null,
  K: "310", // black
  W: "BLANC", // white
  B: "938", // darkest brown
  b: "898", // a brown beside it
  t: "437", // light tan
  T: "436", // tan, 12 away from it
  o: "415", // pearl gray
  p: "762", // paler gray
  R: "321", // red
  G: "318", // mid gray
};
const draw = (...rows: string[]): PixelGrid => rows.map((r) => [...r].map((c) => THREADS[c]));
const show = (grid: PixelGrid) =>
  grid.map((r) => r.map((c) => Object.keys(THREADS).find((k) => THREADS[k] === c)).join(""));

describe("cleanStrays", () => {
  it("folds a speck into the color around it", () => {
    const { grid, changes } = cleanStrays(draw("tttt", "tTtt", "tttt"), "light");
    expect(show(grid)).toEqual(["tttt", "tttt", "tttt"]);
    expect(changes).toEqual([{ x: 1, y: 1, to: "437" }]);
  });

  it("picks the closest color it touches, not the commonest", () => {
    // Tan on the edge between black and light tan.
    const { grid } = cleanStrays(draw("KKKttt", "KKTttt", "KKKKtt", "KKKKtt"), "light");
    expect(show(grid)[1]).toBe("KKtttt");
  });

  it("changes nothing when off, and hands the same grid back when there is nothing to do", () => {
    const speck = draw("ttt", "tTt", "ttt");
    expect(cleanStrays(speck, "off")).toEqual({ grid: speck, changes: [] });
    const plain = draw("ttt", "ttt");
    expect(cleanStrays(plain, "strong").grid).toBe(plain);
    expect(cleanStrays([], "strong").changes).toEqual([]);
  });

  it("does not change the grid it was given", () => {
    const before = draw("ttt", "tTt", "ttt");
    cleanStrays(before, "light");
    expect(show(before)).toEqual(["ttt", "tTt", "ttt"]);
  });

  describe("keeps what looks meant", () => {
    const kept = (...rows: string[]) => {
      expect(show(cleanStrays(draw(...rows), "light").grid)).toEqual(rows);
      expect(show(cleanStrays(draw(...rows), "strong").grid)).toEqual(rows);
    };

    it("the highlight in a dark eye", () => kept("BBBBBB", "BKKKKB", "BKWKKB", "BKKKKB", "BKKKKB", "BBBBBB"));
    it("a letter i, dot and all", () => kept("ttttt", "ttKtt", "ttttt", "ttKtt", "ttKtt", "ttKtt", "ttttt"));
    it("a one-stitch diagonal line in a close color", () =>
      kept("Tttttttt", "tTtttttt", "ttTttttt", "tttTtttt", "ttttTttt", "tttttTtt", "ttttttTt", "tttttttT"));
    it("a short stroke in a bold color", () => kept("ttttt", "tRRRt", "ttttt"));
    it("a dot of bold color on bare canvas", () => kept(".....", "..R..", "....."));
    it("a dark pupil of several stitches", () => kept("tttttt", "ttKKtt", "ttKKtt", "tttttt"));
    it("bare canvas inside the stitching", () => kept("tttt", "t.tt", "tttt"));
  });

  it("gives a straight line of three more say than a clump of three", () => {
    // The same three stitches: under the limit as a clump, over it as a line.
    const line = draw("TTTTT", "TtttT", "TTTTT", "TTTTT");
    const clump = draw("TTTTT", "TttTT", "TtTTT", "TTTTT");
    expect(cleanStrays(line, "strong").changes).toHaveLength(3);
    expect(cleanStrays(clump, "strong").changes).toHaveLength(3);
    const greys = (rows: string[]) => cleanStrays(draw(...rows), "strong").changes.length;
    expect(greys(["bbbbb", "bBBBb", "bbbbb"])).toBe(3);
    // 310 is 19 from 938: 19 x sqrt(3) = 33 as a clump, 52 as a stroke.
    expect(greys(["BBBBB", "BKKBB", "BKBBB", "BBBBB"])).toBe(3);
    expect(greys(["BBBBB", "BKKKB", "BBBBB", "BBBBB"])).toBe(0);
  });

  it("leaves groups past the limit alone, and strong takes larger ones than light", () => {
    const three = draw("ttttt", "tTTtt", "tTttt", "ttttt");
    expect(cleanStrays(three, "light").changes).toHaveLength(0);
    expect(cleanStrays(three, "strong").changes).toHaveLength(3);
    const seven = draw("tttttt", "tTTTTt", "tTTTtt", "tttttt");
    expect(cleanStrays(seven, "strong").changes).toHaveLength(0);
  });

  it("takes a pale speck off bare canvas but never widens a hole", () => {
    expect(show(cleanStrays(draw(".....", "..p..", "....."), "light").grid)).toEqual([".....", ".....", "....."]);
    // One bare stitch beside it: it folds into stitches, not into the hole.
    expect(show(cleanStrays(draw("oooo", "o.po", "oooo"), "light").grid)).toEqual(["oooo", "o.oo", "oooo"]);
  });

  it("settles two specks side by side instead of trading their colors", () => {
    const { grid } = cleanStrays(draw("BBBBB", "BbBBB", "BBbBB", "BBBBB"), "light");
    expect(show(grid)).toEqual(["BBBBB", "BBBBB", "BBBBB", "BBBBB"]);
    const pair = cleanStrays(draw("tT"), "light").grid[0];
    expect(new Set(pair).size).toBe(1);
  });

  it("is settled after one go", () => {
    const threads = "tTobBG";
    let seed = 5;
    const noise = Array.from({ length: 40 }, () =>
      Array.from({ length: 40 }, () => THREADS[threads[(seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 6]]),
    );
    const once = cleanStrays(noise, "light").grid;
    expect(cleanStrays(once, "light").changes.length).toBeLessThan(5);
  });

  it("does not walk a stitch to a far color in small steps", () => {
    // Each gray is close to the next; the first is far from the last.
    const { grid } = cleanStrays(draw("WWWWWW", "WWGoWW", "WWWWWW"), "light");
    expect(grid[1][2]).not.toBe("BLANC");
  });

  it("only touches a group that is entirely inside the selection", () => {
    const grid = draw("tttttt", "tTTttT", "tttttt");
    const { changes } = cleanStrays(grid, "light", (x) => x >= 2);
    expect(changes).toEqual([{ x: 5, y: 1, to: "437" }]);
  });

  it("treats a thread it doesn't know as too different to touch", () => {
    const grid = draw("ttt", "ttt", "ttt");
    grid[1][1] = "no-such-thread";
    expect(cleanStrays(grid, "strong").changes).toEqual([]);
  });

  it("is quick on the largest canvas", () => {
    let seed = 9;
    const codes = Object.values(THREADS);
    const grid = Array.from({ length: 648 }, () =>
      Array.from({ length: 648 }, () => codes[(seed = (seed * 1103515245 + 12345) & 0x7fffffff) % codes.length]),
    );
    // Processor time, not the clock: a busy machine must not fail this.
    const start = process.cpuUsage();
    cleanStrays(grid, "strong");
    const used = process.cpuUsage(start);
    expect((used.user + used.system) / 1000).toBeLessThan(4000);
  });
});

describe("on layers", () => {
  const layer = (grid: PixelGrid, over = {}) => ({ name: "l", grid, visible: true, locked: false, ...over });
  const below = draw("ttt", "tTt", "ttt");

  it("changes the layer the stray shows on and leaves the others as they were", () => {
    const top = draw("...", "...", "..R");
    const layers = [layer(below), layer(top)];
    const composite = draw("ttt", "tTt", "ttR");
    const changes = findLayerStrays(layers, composite, "light", null);
    const next = applyStrayChanges(layers, changes);
    expect(show(next[0].grid)).toEqual(["ttt", "ttt", "ttt"]);
    expect(next[1]).toBe(layers[1]);
    expect(show(below)).toEqual(["ttt", "tTt", "ttt"]);
  });

  it("leaves a stray on a locked layer, or outside the selection", () => {
    expect(findLayerStrays([layer(below, { locked: true })], below, "light", null)).toEqual([]);
    const selection = below.map((r) => r.map(() => false));
    expect(findLayerStrays([layer(below)], below, "light", selection)).toEqual([]);
    selection[1][1] = true;
    expect(findLayerStrays([layer(below)], below, "light", selection)).toHaveLength(1);
  });

  it("takes a speck out of every layer, so none shows through, and skips hidden ones", () => {
    const speck = draw("...", ".p.", "...");
    const layers = [layer(speck), layer(speck), layer(speck, { visible: false })];
    const next = applyStrayChanges(layers, findLayerStrays(layers, speck, "light", null));
    expect(next[0].grid[1][1]).toBeNull();
    expect(next[1].grid[1][1]).toBeNull();
    expect(next[2]).toBe(layers[2]);
  });
});
