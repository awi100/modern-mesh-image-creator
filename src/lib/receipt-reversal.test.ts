import { describe, expect, it } from "vitest";
import { planReversal, stockKey, type ReversibleLayer } from "./receipt-reversal";
import type { StockTarget } from "./receiving";

const canvasAt = (id: string): StockTarget => ({
  model: "design",
  id,
  field: "canvasPrinted",
});

const layer = (over: Partial<ReversibleLayer> = {}): ReversibleLayer => ({
  id: "layer-1",
  quantity: 50,
  remaining: 50,
  landedUnitCost: 3.44,
  label: "Fenway Frank",
  target: canvasAt("design-1"),
  ...over,
});

const plan = (over: Partial<Parameters<typeof planReversal>[0]> = {}) =>
  planReversal({
    receiptId: "receipt-1",
    reversedAt: null,
    layers: [layer()],
    stock: [{ target: canvasAt("design-1"), onHand: 50 }],
    receiptLineUnits: 50,
    ...over,
  });

describe("planReversal", () => {
  it("puts back exactly what the receipt added", () => {
    const p = plan();
    expect(p.problems).toEqual([]);
    expect(p.totalUnits).toBe(50);
    expect(p.stock).toHaveLength(1);
    expect(p.stock[0].take).toBe(50);
    expect(p.stock[0].onHand).toBe(50);
  });

  it("values what comes off the books at the rate it was booked at", () => {
    expect(plan().totalCost).toBe(172); // 50 * 3.44
  });

  it("allows a reversal when stock has grown since — a later receipt is not this one", () => {
    const p = plan({ stock: [{ target: canvasAt("design-1"), onHand: 130 }] });
    expect(p.problems).toEqual([]);
    expect(p.stock[0].take).toBe(50);
  });

  it("refuses when units have left since, and says how many", () => {
    const p = plan({ stock: [{ target: canvasAt("design-1"), onHand: 38 }] });
    expect(p.problems).toHaveLength(1);
    expect(p.problems[0]).toContain("only 38");
    expect(p.problems[0]).toContain("12 have left");
    expect(p.problems[0]).toContain("-12");
  });

  it("refuses a receipt that is already reversed", () => {
    const p = plan({ reversedAt: new Date("2026-12-18T05:00:00Z") });
    expect(p.problems.join(" ")).toContain("already reversed on 2026-12-18");
  });

  it("refuses when no layer carries the receipt id", () => {
    // A receipt written before CostLayer.receiptId existed. Its layers are
    // real and unidentifiable, so guessing is the one thing not to do.
    const p = plan({ layers: [], stock: [], receiptLineUnits: 50 });
    expect(p.problems.join(" ")).toContain("predates CostLayer.receiptId");
  });

  it("is a no-op, not a problem, for a receipt that booked nothing", () => {
    const p = plan({ layers: [], stock: [], receiptLineUnits: 0 });
    expect(p.problems).toEqual([]);
    expect(p.totalUnits).toBe(0);
  });

  it("refuses a layer that has been partly consumed, and says how much", () => {
    const p = plan({ layers: [layer({ remaining: 30 })] });
    expect(p.problems.join(" ")).toContain("20 of 50 unit(s) consumed");
  });

  it("refuses a layer whose remaining exceeds its quantity", () => {
    const p = plan({ layers: [layer({ remaining: 60 })] });
    expect(p.problems.join(" ")).toContain("should be impossible");
  });

  it("refuses a layer with no stock target", () => {
    const p = plan({ layers: [layer({ target: null })], stock: [] });
    expect(p.problems.join(" ")).toContain("no stock target");
  });

  it("refuses when a target's current count cannot be read", () => {
    // Not treated as zero: a missing reading would otherwise make the
    // enough-on-hand check pass by being unable to see the row.
    const p = plan({ stock: [] });
    expect(p.problems.join(" ")).toContain("No current count");
  });

  describe("two layers on one stock row", () => {
    // The kit-pool failure in a different hat: checked one at a time, each
    // layer passes against the same untouched count, then together they
    // overdraw it.
    const two = [
      layer({ id: "a", quantity: 30, remaining: 30, label: "Fenway Frank (first box)" }),
      layer({ id: "b", quantity: 30, remaining: 30, label: "Fenway Frank (second box)" }),
    ];

    it("sums them before comparing with what is on hand", () => {
      const p = plan({ layers: two, stock: [{ target: canvasAt("design-1"), onHand: 40 }] });
      expect(p.problems).toHaveLength(1);
      expect(p.problems[0]).toContain("added 60");
      expect(p.problems[0]).toContain("only 40");
    });

    it("aggregates into one decrement when there is enough", () => {
      const p = plan({ layers: two, stock: [{ target: canvasAt("design-1"), onHand: 60 }] });
      expect(p.problems).toEqual([]);
      expect(p.stock).toHaveLength(1);
      expect(p.stock[0].take).toBe(60);
      expect(p.stock[0].labels).toHaveLength(2);
    });
  });

  it("keeps separate rows separate", () => {
    const p = plan({
      layers: [
        layer({ id: "a", target: canvasAt("design-1"), quantity: 10, remaining: 10 }),
        layer({ id: "b", target: canvasAt("design-2"), quantity: 20, remaining: 20, label: "Lobster" }),
      ],
      stock: [
        { target: canvasAt("design-1"), onHand: 10 },
        { target: canvasAt("design-2"), onHand: 20 },
      ],
    });
    expect(p.problems).toEqual([]);
    expect(p.stock.map((s) => s.take).sort((x, y) => x - y)).toEqual([10, 20]);
  });

  it("treats the same design's home and Andover columns as different rows", () => {
    const home: StockTarget = { model: "design", id: "d", field: "canvasPrinted" };
    const andover: StockTarget = { model: "design", id: "d", field: "canvasAndover" };
    expect(stockKey(home)).not.toBe(stockKey(andover));
    const p = plan({
      layers: [
        layer({ id: "a", target: home, quantity: 5, remaining: 5 }),
        layer({ id: "b", target: andover, quantity: 5, remaining: 5 }),
      ],
      stock: [
        { target: home, onHand: 5 },
        { target: andover, onHand: 5 },
      ],
    });
    expect(p.problems).toEqual([]);
    expect(p.stock).toHaveLength(2);
  });

  it("reports every problem at once rather than the first", () => {
    const p = plan({
      reversedAt: new Date("2026-12-01T05:00:00Z"),
      layers: [layer({ remaining: 10 })],
      stock: [{ target: canvasAt("design-1"), onHand: 2 }],
    });
    expect(p.problems.length).toBeGreaterThanOrEqual(3);
  });

  it("holds the exact-fit boundary open", () => {
    // Taking a column to exactly 0 is fine; below it is not.
    expect(plan({ stock: [{ target: canvasAt("design-1"), onHand: 50 }] }).problems).toEqual([]);
    expect(plan({ stock: [{ target: canvasAt("design-1"), onHand: 49 }] }).problems).toHaveLength(1);
  });
});
