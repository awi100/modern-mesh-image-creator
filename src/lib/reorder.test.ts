import { describe, it, expect } from "vitest";
import {
  analyse,
  clampParam,
  effectiveDays,
  isRetiredSupply,
  needsReorder,
  sortRows,
  summarise,
  DEFAULT_LEAD_WEEKS,
  WINDOW_DAYS,
  type ReorderRow,
} from "./reorder";

const P = { leadWeeks: 6, safetyWeeks: 10, targetCoverWeeks: 26 };
const days = (n: number) => n;

describe("status", () => {
  it("says reorder_now when stock runs out inside the lead time", () => {
    // 10 sold in 90 days ≈ 0.78/wk; 4 in stock ≈ 5.1 weeks, inside the 6-week lead.
    const r = analyse({ stock: 4, units: 10, effectiveDays: days(90) }, P);
    expect(r.status).toBe("reorder_now");
    expect(r.weeksOfSupply).toBeLessThanOrEqual(P.leadWeeks);
  });

  it("says reorder_soon between the lead time and the buffer", () => {
    const r = analyse({ stock: 10, units: 10, effectiveDays: days(90) }, P);
    expect(r.status).toBe("reorder_soon");
    expect(r.weeksOfSupply!).toBeGreaterThan(P.leadWeeks);
    expect(r.weeksOfSupply!).toBeLessThanOrEqual(P.leadWeeks + P.safetyWeeks);
  });

  it("says ok beyond the buffer", () => {
    expect(analyse({ stock: 200, units: 10, effectiveDays: days(90) }, P).status).toBe("ok");
  });

  it("says no_sales when nothing sold, however empty the shelf is", () => {
    // Zero velocity means weeks-of-supply is infinite, not zero. Flagging an
    // empty shelf nobody is buying from would bury the real reorders.
    const r = analyse({ stock: 0, units: 0, effectiveDays: days(90) }, P);
    expect(r.status).toBe("no_sales");
    expect(r.weeksOfSupply).toBeNull();
    expect(r.suggestedQty).toBe(0);
  });

  it("treats the boundary as inside the more urgent band", () => {
    // Exactly 6 weeks of cover against a 6-week lead: the order has to go today.
    const r = analyse({ stock: 6, units: 7, effectiveDays: days(49) }, P);
    expect(r.weeksOfSupply).toBe(6);
    expect(r.status).toBe("reorder_now");
  });
});

describe("suggested quantity", () => {
  it("covers the lead time plus the target cushion, less what we hold", () => {
    // 1/wk over (6 + 26) weeks = 32 wanted, 10 held → order 22.
    const r = analyse({ stock: 10, units: 13, effectiveDays: days(91) }, P);
    expect(r.weeklyVelocity).toBe(1);
    expect(r.suggestedQty).toBe(22);
  });

  it("never suggests a negative order", () => {
    expect(analyse({ stock: 500, units: 13, effectiveDays: days(91) }, P).suggestedQty).toBe(0);
  });

  it("scales with the lead time, which is why kits and canvases differ", () => {
    const input = { stock: 0, units: 13, effectiveDays: days(91) };
    const canvas = analyse(input, { ...P, leadWeeks: DEFAULT_LEAD_WEEKS.canvas });
    const kit = analyse(input, { ...P, leadWeeks: DEFAULT_LEAD_WEEKS.kit });
    // The kit supplier takes ~13 weeks against the printer's 6, so the same
    // seller needs 7 more weeks of cover ordered up front.
    expect(kit.suggestedQty - canvas.suggestedQty).toBe(DEFAULT_LEAD_WEEKS.kit - DEFAULT_LEAD_WEEKS.canvas);
  });
});

describe("effectiveDays", () => {
  const now = new Date("2026-12-03T00:00:00Z");

  it("caps at the window for anything older than it", () => {
    expect(effectiveDays(new Date("2024-01-01T00:00:00Z"), now)).toBe(WINDOW_DAYS);
  });

  it("uses the item's age when it is younger than the window", () => {
    // A two-week-old design averaged over 90 days reads as a slow seller.
    const d = effectiveDays(new Date("2026-11-19T00:00:00Z"), now);
    expect(d).toBeCloseTo(14, 5);
  });

  it("never returns less than a day, so the rate cannot divide by zero", () => {
    expect(effectiveDays(now, now)).toBe(1);
  });

  it("applies a floor, which is what stops a young supply row inventing demand", () => {
    // A Supply row's createdAt is when it was ADDED HERE, not when the product
    // started selling — the loose-thread rows were seeded two days before this.
    // Over 2 days, one sale reads as 3.5/wk; over the 21-day floor, 0.33/wk.
    const twoDaysOld = new Date("2026-12-01T00:00:00Z");
    expect(effectiveDays(twoDaysOld, now)).toBeCloseTo(2, 5);
    expect(effectiveDays(twoDaysOld, now, WINDOW_DAYS, 21)).toBe(21);
  });

  it("still caps at the window, so the floor can never widen it", () => {
    expect(effectiveDays(new Date("2024-01-01T00:00:00Z"), now, 30, 90)).toBe(30);
  });
});

describe("low confidence", () => {
  it("flags a rate built on too few units", () => {
    expect(analyse({ stock: 1, units: 3, effectiveDays: days(90) }, P).lowConfidence).toBe(true);
    expect(analyse({ stock: 1, units: 4, effectiveDays: days(90) }, P).lowConfidence).toBe(false);
  });

  it("flags a rate built on too short a history", () => {
    expect(analyse({ stock: 1, units: 20, effectiveDays: days(20) }, P).lowConfidence).toBe(true);
    expect(analyse({ stock: 1, units: 20, effectiveDays: days(21) }, P).lowConfidence).toBe(false);
  });
});

describe("clampParam", () => {
  it("falls back on missing and unparseable values", () => {
    expect(clampParam(null, 6, 1, 52)).toBe(6);
    expect(clampParam("", 6, 1, 52)).toBe(6);
    expect(clampParam("abc", 6, 1, 52)).toBe(6);
  });

  it("clamps into range and otherwise passes the value through", () => {
    expect(clampParam("13", 6, 1, 52)).toBe(13);
    expect(clampParam("999", 6, 1, 52)).toBe(52);
    expect(clampParam("-3", 6, 1, 52)).toBe(1);
  });

  it("honours a min of 0, so safetyWeeks=0 is a choice and not junk", () => {
    // "Flag only what runs out inside the lead time" is a real setting. The
    // caller's `min` decides whether a kind accepts it; falling back on any 0
    // made min: 0 unreachable.
    expect(clampParam("0", 10, 0, 52)).toBe(0);
    expect(clampParam("0", 6, 1, 52)).toBe(1);
  });
});

describe("sorting and summary", () => {
  const row = (over: Partial<ReorderRow>): ReorderRow => ({
    kind: "canvas", id: "x", key: "x", name: "x", subtitle: null, href: "#",
    previewImageUrl: null, meshCount: 18, stock: 0, here: 0, market: 0, andover: 0,
    unitsInWindow: 0, totalSold: 0,
    weeklyVelocity: 1, weeksOfSupply: 10, status: "ok", suggestedQty: 0, lowConfidence: false,
    ...over,
  });

  it("puts the most urgent first, then soonest to run out", () => {
    const sorted = sortRows([
      row({ key: "ok", status: "ok", weeksOfSupply: 40 }),
      row({ key: "none", status: "no_sales", weeksOfSupply: null }),
      row({ key: "now-late", status: "reorder_now", weeksOfSupply: 5 }),
      row({ key: "soon", status: "reorder_soon", weeksOfSupply: 12 }),
      row({ key: "now-early", status: "reorder_now", weeksOfSupply: 1 }),
    ]);
    expect(sorted.map((r) => r.key)).toEqual(["now-early", "now-late", "soon", "ok", "none"]);
  });

  it("breaks a tie on cover with the faster seller", () => {
    const sorted = sortRows([
      row({ key: "slow", status: "reorder_now", weeksOfSupply: 3, weeklyVelocity: 0.5 }),
      row({ key: "fast", status: "reorder_now", weeksOfSupply: 3, weeklyVelocity: 9 }),
    ]);
    expect(sorted[0].key).toBe("fast");
  });

  it("does not mutate the array it was given", () => {
    const rows = [row({ key: "a", status: "ok" }), row({ key: "b", status: "reorder_now" })];
    sortRows(rows);
    expect(rows.map((r) => r.key)).toEqual(["a", "b"]);
  });

  it("totals only what is actually being ordered", () => {
    // An "ok" row can still carry a top-up figure; it must not land in the
    // headline number she orders against.
    const s = summarise([
      row({ status: "reorder_now", suggestedQty: 20 }),
      row({ status: "reorder_soon", suggestedQty: 5 }),
      row({ status: "ok", suggestedQty: 99 }),
      row({ status: "no_sales", suggestedQty: 0 }),
    ]);
    expect(s.totalUnitsToOrder).toBe(25);
    expect(s).toMatchObject({ total: 4, reorderNow: 1, reorderSoon: 1, ok: 1, noSales: 1 });
  });
});

describe("isRetiredSupply", () => {
  it("matches the retired rows kept only so old order lines resolve", () => {
    expect(isRetiredSupply("Project Bag (retired)")).toBe(true);
    expect(isRetiredSupply("Embroidery Scissors (retired)")).toBe(true);
    expect(isRetiredSupply("  Project Bag (Retired)  ")).toBe(true);
  });

  it("leaves live rows alone, including ones that merely mention it", () => {
    expect(isRetiredSupply("Project Bag")).toBe(false);
    expect(isRetiredSupply("Green Gingham NEW! Project Bag")).toBe(false);
    // Only a trailing marker counts, so a product genuinely named this way
    // mid-string is not swept out of the buying list.
    expect(isRetiredSupply("(retired) badge holder")).toBe(false);
  });
});

describe("needsReorder", () => {
  it("covers both flagged states and neither of the calm ones", () => {
    expect(needsReorder("reorder_now")).toBe(true);
    expect(needsReorder("reorder_soon")).toBe(true);
    expect(needsReorder("ok")).toBe(false);
    expect(needsReorder("no_sales")).toBe(false);
  });
});
