import { describe, it, expect } from "vitest";
import { stockElsewhere, describeElsewhere } from "./stock-elsewhere";

describe("stockElsewhere", () => {
  it("says nothing when home covers what is owed", () => {
    expect(stockElsewhere({ home: 5, market: 2, andover: 40, needed: 5 })).toBeNull();
    expect(stockElsewhere({ home: 9, market: 0, andover: 0, needed: 5 })).toBeNull();
  });

  it("says nothing when the row owes nothing", () => {
    expect(stockElsewhere({ home: 0, market: 2, andover: 40, needed: 0 })).toBeNull();
  });

  // The trigger is home < needed, NOT home === 0: one canvas against an order
  // for three is just as short, and the 40 at Andover just as relevant.
  it("triggers on a partial shortfall, not only an empty shelf", () => {
    expect(stockElsewhere({ home: 1, market: 0, andover: 40, needed: 3 })).toMatchObject({
      short: 2, andover: 40, covered: true, stillShort: 0,
    });
  });

  it("reports both locations and their total", () => {
    expect(stockElsewhere({ home: 0, market: 2, andover: 40, needed: 6 })).toEqual({
      short: 6, market: 2, andover: 40, elsewhere: 42, covered: true, stillShort: 0,
    });
  });

  it("reports what would still be missing after taking everything elsewhere", () => {
    expect(stockElsewhere({ home: 0, market: 1, andover: 2, needed: 10 })).toEqual({
      short: 10, market: 1, andover: 2, elsewhere: 3, covered: false, stillShort: 7,
    });
  });

  // Rendered rather than left blank: "we looked, there are none" must not look
  // the same as a row that was never asked the question.
  it("still reports when there is nothing anywhere", () => {
    expect(stockElsewhere({ home: 0, market: 0, andover: 0, needed: 4 })).toEqual({
      short: 4, market: 0, andover: 0, elsewhere: 0, covered: false, stillShort: 4,
    });
  });

  // Same floor as stock-draw: a column that has already gone negative must not
  // read as a credit.
  it("floors negative counts to zero instead of trusting them", () => {
    expect(stockElsewhere({ home: -5, market: -2, andover: -1, needed: 3 })).toEqual({
      short: 3, market: 0, andover: 0, elsewhere: 0, covered: false, stillShort: 3,
    });
  });

  it("floors fractional counts", () => {
    expect(stockElsewhere({ home: 0.9, market: 2.7, andover: 0, needed: 3.2 })).toMatchObject({
      short: 3, market: 2, elsewhere: 2,
    });
  });

  it("treats a NaN count as zero rather than propagating it", () => {
    expect(stockElsewhere({ home: NaN, market: 5, andover: NaN, needed: 2 })).toMatchObject({
      short: 2, market: 5, andover: 0, covered: true,
    });
  });
});

describe("describeElsewhere", () => {
  const report = (i: Parameters<typeof stockElsewhere>[0]) => stockElsewhere(i)!;

  it("names both locations when both hold stock", () => {
    expect(describeElsewhere(report({ home: 0, market: 2, andover: 40, needed: 6 })))
      .toBe("6 short — 2 in the tote, 40 at Andover");
  });

  it("leaves out an empty location", () => {
    expect(describeElsewhere(report({ home: 0, market: 0, andover: 40, needed: 6 })))
      .toBe("6 short — 40 at Andover");
  });

  it("says so when there is nothing anywhere", () => {
    expect(describeElsewhere(report({ home: 0, market: 0, andover: 0, needed: 4 })))
      .toBe("4 short, none in the tote or at Andover");
  });

  it("carries the remaining shortfall when elsewhere cannot cover it", () => {
    expect(describeElsewhere(report({ home: 0, market: 1, andover: 2, needed: 10 })))
      .toBe("10 short — 1 in the tote, 2 at Andover, still 7 short");
  });
});
