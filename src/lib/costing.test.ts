import { describe, it, expect } from "vitest";
import {
  allocateCosts,
  canvasTierFor,
  canvasTierCost,
  defaultOpeningUnitCost,
  sourcedCarriesCanvas,
  splitUnitsEvenly,
  valueNewestFirst,
  landedUnitCost,
  poolReplacementCost,
  valueFifo,
  consumeFifo,
  weightedAverage,
  periodicConsumption,
  consumptionBreakdown,
  round2,
  type Layer,
} from "./costing";

const layer = (
  id: string,
  qty: number,
  cost: number,
  day: string,
  estimated = false,
): Layer => ({
  id,
  quantity: qty,
  remaining: qty,
  landedUnitCost: cost,
  receivedAt: new Date(day),
  estimated,
});

describe("landed cost allocation", () => {
  it("splits freight by value, and the parts add back to the whole", () => {
    // The real Sanhome invoice: SH20261010.
    const lines = [
      { id: "ne", quantity: 300, unitCost: 3.2 },   // $960.00
      { id: "southie", quantity: 100, unitCost: 3.92 }, // $392.00
    ];
    const alloc = allocateCosts(lines, 455, "value");
    expect(round2(alloc.get("ne")! + alloc.get("southie")!)).toBe(455);
    // The bigger line carries the bigger share.
    expect(alloc.get("ne")!).toBeGreaterThan(alloc.get("southie")!);
    // 960 / (960 + 392) * 455
    expect(alloc.get("ne")).toBeCloseTo(323.08, 2);
  });

  it("splits by quantity when freight is priced per piece", () => {
    const lines = [
      { id: "ne", quantity: 300, unitCost: 3.2 },
      { id: "southie", quantity: 100, unitCost: 3.92 },
    ];
    const alloc = allocateCosts(lines, 400, "quantity");
    expect(alloc.get("ne")).toBe(300);
    expect(alloc.get("southie")).toBe(100);
  });

  it("gives rounding drift to the largest line so the total is exact", () => {
    const lines = [
      { id: "a", quantity: 1, unitCost: 1 },
      { id: "b", quantity: 1, unitCost: 1 },
      { id: "c", quantity: 1, unitCost: 1 },
    ];
    const alloc = allocateCosts(lines, 10, "value");
    expect(round2([...alloc.values()].reduce((a, b) => a + b, 0))).toBe(10);
  });

  it("splits evenly when there is nothing to weight by", () => {
    const lines = [
      { id: "a", quantity: 0, unitCost: 0 },
      { id: "b", quantity: 0, unitCost: 0 },
    ];
    const alloc = allocateCosts(lines, 50, "value");
    expect(alloc.get("a")).toBe(25);
    expect(alloc.get("b")).toBe(25);
  });

  it("computes a landed unit cost that includes freight", () => {
    // Raincoat Pup: 300 @ $3.25 + $260 FedEx = $1,235 / 300
    expect(landedUnitCost(300, 3.25, 260)).toBeCloseTo(4.12, 2);
  });
});

describe("free replacement units", () => {
  it("spreads the money paid over every unit that arrived", () => {
    // Aperol Spritz: 200 invoiced at $3.20 with $66 of freight on the line,
    // then a free reprint of 140 after the first run printed badly.
    const paid = { quantity: 200, unitCost: 3.2, allocatedCost: 66 };
    expect(landedUnitCost(200, 3.2, 66)).toBeCloseTo(3.53, 2);
    const pooled = poolReplacementCost(paid, 140);
    expect(pooled).toBeCloseTo(2.08, 2);
    // The total capitalised is unchanged bar penny rounding: a rate held to
    // cents can be up to half a cent off per unit, which over 340 units is
    // $1.20. Same effect as the $1.47 across the whole Sanhome import.
    expect(round2(pooled * 340)).toBeCloseTo(200 * 3.2 + 66, -1);
    expect(Math.abs(pooled * 340 - (200 * 3.2 + 66))).toBeLessThan(340 * 0.005);
  });

  it("leaves a line alone when nothing was sent free", () => {
    const paid = { quantity: 100, unitCost: 5, allocatedCost: 100 };
    expect(poolReplacementCost(paid, 0)).toBe(landedUnitCost(100, 5, 100));
  });

  it("values free units as real stock, not as nothing", () => {
    // 340 held, all at the pooled rate: a free canvas is still a canvas, and
    // dropping it out of the valuation would understate what we hold.
    const pooled = poolReplacementCost({ quantity: 200, unitCost: 3.2, allocatedCost: 66 }, 140);
    const v = valueFifo(340, [
      layer("paid", 200, pooled, "2026-06-01"),
      layer("free", 140, pooled, "2026-08-01"),
    ]);
    expect(v.uncoveredUnits).toBe(0);
    expect(v.value).toBeCloseTo(706, -1); // 707.20 — penny rounding, as above
  });
});

describe("FIFO valuation", () => {
  const march = layer("mar", 100, 5, "2026-03-01");
  const july = layer("jul", 100, 6, "2026-07-01");
  const october = layer("oct", 100, 7, "2026-10-01");

  it("keeps each purchase price rather than overwriting it", () => {
    const v = valueFifo(300, [march, july, october]);
    expect(v.value).toBe(100 * 5 + 100 * 6 + 100 * 7);
    expect(v.uncoveredUnits).toBe(0);
  });

  it("values what is left from the OLDEST layers first", () => {
    // 150 on hand: 100 from March, 50 from July.
    const v = valueFifo(150, [march, july, october]);
    expect(v.value).toBe(100 * 5 + 50 * 6);
  });

  it("reports units no layer covers instead of guessing a price", () => {
    const v = valueFifo(250, [march]); // only 100 costed
    expect(v.coveredUnits).toBe(100);
    expect(v.uncoveredUnits).toBe(150);
    expect(v.value).toBe(500);
  });

  it("flags a valuation that leaned on an estimated layer", () => {
    const opening = layer("open", 40, 4.5, "2026-01-01", true);
    expect(valueFifo(40, [opening]).estimated).toBe(true);
    expect(valueFifo(100, [march]).estimated).toBe(false);
  });

  it("offers weighted average from the same layers", () => {
    expect(weightedAverage([march, july, october])).toBe(6);
    expect(weightedAverage([])).toBeNull();
  });
});

describe("FIFO consumption", () => {
  it("takes the oldest cost first and says which layers to draw down", () => {
    const march = layer("mar", 100, 5, "2026-03-01");
    const july = layer("jul", 100, 6, "2026-07-01");
    const r = consumeFifo(120, [march, july]);
    expect(r.cost).toBe(100 * 5 + 20 * 6);
    expect(r.draws).toEqual([
      { layerId: "mar", units: 100, unitCost: 5 },
      { layerId: "jul", units: 20, unitCost: 6 },
    ]);
    expect(r.shortUnits).toBe(0);
  });

  it("reports a shortfall rather than inventing a cost for it", () => {
    const r = consumeFifo(50, [layer("a", 20, 5, "2026-03-01")]);
    expect(r.cost).toBe(100);
    expect(r.shortUnits).toBe(30);
  });
});

describe("periodic consumption", () => {
  it("treats bought-minus-remaining as used", () => {
    const c = periodicConsumption(100, 35);
    expect(c.consumed).toBe(65);
    expect(c.discrepancy).toBe(0);
  });

  it("flags holding more than was ever bought instead of a negative sale", () => {
    const c = periodicConsumption(10, 25);
    expect(c.consumed).toBe(0);
    expect(c.discrepancy).toBe(15);
  });
});

describe("consumption breakdown", () => {
  it("separates what left with a record from what didn't", () => {
    // 65 gone: Shopify accounts for 40, a logged event for 20, nothing
    // explains the last 5.
    const b = consumptionBreakdown({ consumed: 65, shopifySold: 40, recordedManual: 20 });
    expect(b.unaccounted).toBe(5);
    expect(b.overRecorded).toBe(0);
  });

  it("never reports unaccounted stock as sold", () => {
    const b = consumptionBreakdown({ consumed: 65, shopifySold: 0, recordedManual: 0 });
    expect(b.shopifySold).toBe(0);
    expect(b.unaccounted).toBe(65);
  });

  it("flags more recorded than actually left", () => {
    const b = consumptionBreakdown({ consumed: 10, shopifySold: 8, recordedManual: 6 });
    expect(b.overRecorded).toBe(4);
    expect(b.unaccounted).toBe(0);
  });
});

describe("end-to-end: the worked example from the spec", () => {
  it("buy 100, sell 40, use 20 at an event, give away 5, hold 35", () => {
    // 1. Buy 100 canvases at $5, with $100 freight.
    const alloc = allocateCosts([{ id: "l1", quantity: 100, unitCost: 5 }], 100, "value");
    const unit = landedUnitCost(100, 5, alloc.get("l1")!);
    expect(unit).toBe(6); // ($500 + $100) / 100

    // 2. Receive them: one layer of 100 @ $6.
    const received = 100;
    const layers = [layer("l1", 100, unit, "2026-03-01")];

    // 3-6. 40 sold through Shopify, 20 to a sip-and-stitch, 5 as raffle
    //      prizes. The counted remainder is 35.
    const onHand = 35;

    const c = periodicConsumption(received, onHand);
    expect(c.consumed).toBe(65);

    // 7. Costs. Consumption is valued FIFO at $6.
    const consumed = consumeFifo(c.consumed, layers);
    expect(consumed.cost).toBe(390);

    // Only the Shopify portion is retail COGS. The event and the raffle are
    // recorded separately, and would be misreported as sales if they were not.
    const b = consumptionBreakdown({ consumed: c.consumed, shopifySold: 40, recordedManual: 25 });
    expect(b.shopifySold).toBe(40);
    expect(b.recordedManual).toBe(25);
    expect(b.unaccounted).toBe(0);
    expect(round2(b.shopifySold * unit)).toBe(240); // retail COGS
    expect(round2(b.recordedManual * unit)).toBe(150); // event + promo

    // 8. Ending valuation, and the reconciliation that has to hold:
    //    opening + receipts - consumed = ending.
    const ending = valueFifo(onHand, [
      { ...layers[0], remaining: onHand },
    ]);
    expect(ending.value).toBe(210);
    expect(round2(0 + received * unit - consumed.cost)).toBe(ending.value);
  });

  it("a 13ct intro kit is costed as one bought unit, not as components", () => {
    // Intro kits arrive finished from the supplier, so their landed cost IS
    // the kit. Adding canvas + thread + hardware on top would count the same
    // money twice.
    const kitUnit = landedUnitCost(50, 18.5, 75);
    expect(kitUnit).toBeCloseTo(20, 2);
    const v = valueFifo(50, [layer("k", 50, kitUnit, "2026-09-01")]);
    expect(v.value).toBeCloseTo(1000, 2);
  });
});

/* -------------------------------------------------------------------------- */
/* One invoice line, many stock rows                                          */
/* -------------------------------------------------------------------------- */

describe("splitUnitsEvenly", () => {
  it("conserves the quantity when it divides evenly", () => {
    const shares = splitUnitsEvenly(300, ["a", "b", "c"]);
    expect(shares.map((s) => s.quantity)).toEqual([100, 100, 100]);
    expect(shares.reduce((t, s) => t + s.quantity, 0)).toBe(300);
  });

  it("gives the remainder away one unit at a time rather than rounding it off", () => {
    // 100 across 3 rows is 33.33 each. Rounding each independently loses a
    // unit, and a lost unit is a unit of stock nothing values.
    const shares = splitUnitsEvenly(100, ["a", "b", "c"]);
    expect(shares.map((s) => s.quantity)).toEqual([34, 33, 33]);
    expect(shares.reduce((t, s) => t + s.quantity, 0)).toBe(100);
  });

  it("keeps the rate intact: quantity x rate reconciles against the line", () => {
    // 120 snips at $142.80 landed. However the units are split, every unit
    // carries $1.19 and the line still totals $142.80.
    const quantity = 120;
    const landed = 142.8;
    const rate = landed / quantity;
    const shares = splitUnitsEvenly(quantity, ["red", "blue", "gold", "mint", "sage", "navy", "plum"]);
    const total = shares.reduce((t, s) => t + s.quantity * rate, 0);
    expect(round2(total)).toBe(landed);
  });

  it("returns a row that got nothing, so 'matched but empty' is visible", () => {
    const shares = splitUnitsEvenly(2, ["a", "b", "c"]);
    expect(shares).toHaveLength(3);
    expect(shares.map((s) => s.quantity)).toEqual([1, 1, 0]);
  });

  it("has nothing to say when nothing matched", () => {
    expect(splitUnitsEvenly(300, [])).toEqual([]);
  });

  it("treats a negative quantity as zero rather than inventing stock", () => {
    expect(splitUnitsEvenly(-5, ["a", "b"]).map((s) => s.quantity)).toEqual([0, 0]);
  });
});

/* -------------------------------------------------------------------------- */
/* Opening layers                                                             */
/* -------------------------------------------------------------------------- */

const RATES = {
  skeinCost: 1.25,
  kitHardwareCost: 0.75,
  canvasCostXS: 3,
  canvasCostSmall: 4,
  canvasCostMedium: 5,
  canvasCostLarge: 6,
  canvasCostXL: 6,
  xsMaxArea: 9,
  smallMaxArea: 12,
  mediumMaxArea: 20,
  largeMaxArea: 30,
};

describe("canvas size tiers", () => {
  it("puts each area in the tier the pricing page would", () => {
    expect(canvasTierFor(6.25, RATES)).toBe("XS"); // 2.5 x 2.5
    expect(canvasTierFor(9, RATES)).toBe("XS"); // on the cutoff, inclusive
    expect(canvasTierFor(12, RATES)).toBe("Small");
    expect(canvasTierFor(17.5, RATES)).toBe("Medium"); // 2.5 x 7, Comm Ave
    expect(canvasTierFor(30, RATES)).toBe("Large");
    expect(canvasTierFor(93.5, RATES)).toBe("XL"); // 8.5 x 11, the 14ct signs
  });

  it("prices each tier from settings", () => {
    expect(canvasTierCost("XS", RATES)).toBe(3);
    expect(canvasTierCost("XL", RATES)).toBe(6);
  });
});

describe("defaultOpeningUnitCost", () => {
  it("prices a canvas we printed off its finished size", () => {
    expect(defaultOpeningUnitCost({ kind: "canvas", areaSqIn: 93.5 }, RATES)).toBe(6);
    expect(defaultOpeningUnitCost({ kind: "canvas", areaSqIn: 6.25 }, RATES)).toBe(3);
  });

  it("prices a bag we packed as its skeins plus the hardware", () => {
    // 2 skeins of 909 + 1 BLANC = 3 x $1.25, plus needles/threader/bag.
    expect(defaultOpeningUnitCost({ kind: "kit", skeinCount: 3 }, RATES)).toBe(4.5);
  });

  it("prices loose thread at one skein", () => {
    expect(defaultOpeningUnitCost({ kind: "thread" }, RATES)).toBe(1.25);
    expect(defaultOpeningUnitCost({ kind: "supply", looseThread: true }, RATES)).toBe(1.25);
  });

  it("refuses to guess rather than returning something plausible", () => {
    // A design whose kit summary was never computed reads 0 skeins. The
    // hardware alone would understate a bag by the whole thread cost, and
    // once written it is indistinguishable from a real figure.
    expect(defaultOpeningUnitCost({ kind: "kit", skeinCount: 0 }, RATES)).toBeNull();
    expect(defaultOpeningUnitCost({ kind: "kit", skeinCount: null }, RATES)).toBeNull();
    // No dimensions, no tier, no rate.
    expect(defaultOpeningUnitCost({ kind: "canvas", areaSqIn: null }, RATES)).toBeNull();
    expect(defaultOpeningUnitCost({ kind: "canvas", areaSqIn: 0 }, RATES)).toBeNull();
    // A bought-in supply's cost comes off an invoice; there is nothing to
    // derive it from.
    expect(defaultOpeningUnitCost({ kind: "supply", looseThread: false }, RATES)).toBeNull();
  });

  it("an opening layer values the units it covers and nothing else", () => {
    // 60 uncovered 8.5x11 canvases at the XL rate, written as one layer.
    const rate = defaultOpeningUnitCost({ kind: "canvas", areaSqIn: 93.5 }, RATES)!;
    const opening = layer("open", 60, rate, "2026-12-31", true);
    const v = valueFifo(60, [opening]);
    expect(v.value).toBe(360);
    expect(v.uncoveredUnits).toBe(0);
    expect(v.estimated).toBe(true); // never passes as an invoiced figure
  });

  it("a second application finds nothing left to cover", () => {
    // The route re-derives the uncovered count, so pressing twice writes 0
    // units the second time instead of doubling the value.
    const opening = layer("open", 60, 6, "2026-12-31", true);
    const first = valueFifo(60, [opening]);
    expect(first.uncoveredUnits).toBe(0);
  });
});

describe("sourcedCarriesCanvas", () => {
  it("is true only for 13ct, whose kits arrive finished", () => {
    expect(sourcedCarriesCanvas(13)).toBe(true);
    expect(sourcedCarriesCanvas(18)).toBe(false);
    expect(sourcedCarriesCanvas(14)).toBe(false);
    expect(sourcedCarriesCanvas(null)).toBe(false);
    expect(sourcedCarriesCanvas(undefined)).toBe(false);
  });
});

describe("valueNewestFirst", () => {
  it("agrees with FIFO when one layer covers everything", () => {
    const only = [layer("a", 100, 3.44, "2026-06-22")];
    expect(valueNewestFirst(80, only).value).toBe(valueFifo(80, only).value);
  });

  it("agrees with FIFO when every layer carries the same rate", () => {
    const flat = [layer("a", 50, 4, "2026-04-23"), layer("b", 50, 4, "2026-11-06")];
    expect(valueNewestFirst(70, flat).value).toBe(valueFifo(70, flat).value);
  });

  it("reaches for the other end when rates have moved", () => {
    // Nothing has consumed either layer, so FIFO prices the stock at April's
    // rate and this prices it at November's. The spread is what the page
    // reports, because on a tax return the difference is the exposure.
    const layers = [layer("apr", 60, 3.2, "2026-04-23"), layer("nov", 60, 4.1, "2026-11-06")];
    expect(valueFifo(60, layers).value).toBe(192);
    expect(valueNewestFirst(60, layers).value).toBe(246);
  });

  it("reports the same uncovered count as FIFO", () => {
    const layers = [layer("a", 10, 5, "2026-01-01")];
    expect(valueNewestFirst(25, layers).uncoveredUnits).toBe(15);
    expect(valueFifo(25, layers).uncoveredUnits).toBe(15);
  });
});
