import { describe, it, expect } from "vitest";
import { stockElsewhere, describeElsewhere } from "./stock-elsewhere";

describe("stockElsewhere", () => {
  it("says nothing when home covers the need", () => {
    expect(stockElsewhere({ home: 5, market: 9, andover: 400, needed: 5 })).toBeNull();
    expect(stockElsewhere({ home: 6, market: 0, andover: 0, needed: 5 })).toBeNull();
  });

  it("says nothing when the row owes nothing", () => {
    expect(stockElsewhere({ home: 0, market: 3, andover: 70, needed: 0 })).toBeNull();
  });

  it("reports the shortfall and where the stock is when home is empty", () => {
    // Summer Should Be Fun on the day the supplier delivery was booked in:
    // nothing at home, 70 bags at Andover.
    const r = stockElsewhere({ home: 0, market: 0, andover: 70, needed: 2 })!;
    expect(r.short).toBe(2);
    expect(r.covered).toBe(true);
    expect(r.options).toEqual([{ location: "andover", held: 70, canMove: 2 }]);
  });

  it("triggers on a partial shortfall, not only on zero at home", () => {
    // The half-covered row is the dangerous one: it looks nearly fine, and
    // hiding the other locations means the 70 that would finish it stay unseen.
    const r = stockElsewhere({ home: 2, market: 0, andover: 70, needed: 5 })!;
    expect(r.short).toBe(3);
    expect(r.options[0].canMove).toBe(3);
  });

  it("never offers to move more than the row owes", () => {
    // A picking list, not a restock: over-fetching from the tote raids stock
    // physically reserved for a craft market.
    const r = stockElsewhere({ home: 0, market: 50, andover: 0, needed: 3 })!;
    expect(r.options[0].held).toBe(50);
    expect(r.options[0].canMove).toBe(3);
  });

  it("budgets across both locations so the two buttons don't double-fetch", () => {
    // 5 short, 2 in the tote, 40 at Andover. Taking both offers brings exactly
    // 5, not 5 + 5.
    const r = stockElsewhere({ home: 0, market: 2, andover: 40, needed: 5 })!;
    expect(r.options).toEqual([
      { location: "market", held: 2, canMove: 2 },
      { location: "andover", held: 40, canMove: 3 },
    ]);
    expect(r.options.reduce((a, o) => a + o.canMove, 0)).toBe(r.short);
    expect(r.covered).toBe(true);
  });

  it("puts the tote first, because it is the closer shelf", () => {
    const r = stockElsewhere({ home: 0, market: 1, andover: 1, needed: 2 })!;
    expect(r.options.map((o) => o.location)).toEqual(["market", "andover"]);
  });

  it("leaves out a location holding none", () => {
    const r = stockElsewhere({ home: 0, market: 0, andover: 4, needed: 1 })!;
    expect(r.options).toHaveLength(1);
    expect(r.options[0].location).toBe("andover");
  });

  it("still reports when there is none anywhere, with no options", () => {
    // "We looked and there are none" must not render identically to "we didn't
    // look" — that is the whole bug this file exists for.
    const r = stockElsewhere({ home: 0, market: 0, andover: 0, needed: 3 })!;
    expect(r).not.toBeNull();
    expect(r.options).toEqual([]);
    expect(r.covered).toBe(false);
    expect(r.stillShort).toBe(3);
  });

  it("reports what is left over when both locations together fall short", () => {
    const r = stockElsewhere({ home: 1, market: 1, andover: 2, needed: 10 })!;
    expect(r.short).toBe(9);
    expect(r.covered).toBe(false);
    expect(r.stillShort).toBe(6);
  });

  it("treats a negative count as nothing, never as capacity", () => {
    // The same floor stock-draw.ts needs: a bucket at -1 has nothing to give,
    // and letting it through returns a negative move.
    const r = stockElsewhere({ home: -2, market: -5, andover: 3, needed: 2 })!;
    expect(r.short).toBe(2);
    expect(r.options).toEqual([{ location: "andover", held: 3, canMove: 2 }]);
  });

  it("floors fractional counts rather than offering a fraction of a canvas", () => {
    const r = stockElsewhere({ home: 0, market: 0, andover: 2.9, needed: 4 })!;
    expect(r.options[0]).toEqual({ location: "andover", held: 2, canMove: 2 });
  });
});

describe("describeElsewhere", () => {
  it("names the biggest holding first", () => {
    const r = stockElsewhere({ home: 0, market: 2, andover: 40, needed: 5 })!;
    expect(describeElsewhere(r)).toBe("5 short — 40 at Andover, 2 in the market tote");
  });

  it("says plainly when there is none anywhere", () => {
    const r = stockElsewhere({ home: 0, market: 0, andover: 0, needed: 3 })!;
    expect(describeElsewhere(r)).toBe("3 short — none in the market tote or at Andover either");
  });

  it("warns when the other locations do not finish the job", () => {
    const r = stockElsewhere({ home: 0, market: 0, andover: 2, needed: 6 })!;
    expect(describeElsewhere(r)).toBe("6 short — 2 at Andover — still 4 short after both");
  });
});
