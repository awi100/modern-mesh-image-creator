import { describe, expect, it } from "vitest";
import { getDmcColorByNumber } from "./dmc-pearl-cotton";
import { MOTIFS, MOTIF_CATEGORIES } from "./motifs";
import { DEFAULT_THREAD, isSoldIn } from "./threads";

describe.each(MOTIFS)("$name", (motif) => {
  it("is a clean rectangle with no bare edge", () => {
    const { rows } = motif;
    for (const row of rows) expect(row.length).toBe(rows[0].length);
    expect(rows[0]).toMatch(/[^.]/);
    expect(rows[rows.length - 1]).toMatch(/[^.]/);
    expect(rows.some((r) => r[0] !== ".")).toBe(true);
    expect(rows.some((r) => r[r.length - 1] !== ".")).toBe(true);
    expect(Math.max(rows.length, rows[0].length)).toBeLessThanOrEqual(32);
  });

  it("uses exactly the colors it names, all real and all sold in the usual thread", () => {
    expect(new Set(motif.rows.join("").replaceAll(".", ""))).toEqual(new Set(Object.keys(motif.colors)));
    for (const dmc of Object.values(motif.colors)) {
      expect(getDmcColorByNumber(dmc), dmc).toBeDefined();
      expect(isSoldIn(DEFAULT_THREAD, dmc), dmc).toBe(true);
    }
  });
});

it("fills every category, with no name used twice", () => {
  for (const category of MOTIF_CATEGORIES) expect(MOTIFS.filter((m) => m.category === category).length).toBeGreaterThanOrEqual(4);
  expect(new Set(MOTIFS.map((m) => m.id)).size).toBe(MOTIFS.length);
  expect(new Set(MOTIFS.map((m) => m.name)).size).toBe(MOTIFS.length);
});
