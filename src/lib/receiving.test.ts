import { describe, it, expect } from "vitest";
import {
  isReceiptLocation,
  lineLandedCost,
  parseThreadKey,
  planReceipt,
  purchaseOrderStatusAfter,
  receiptUnitCost,
  stockTargetFor,
  type ReceivableLine,
} from "./receiving";

const line = (over: Partial<ReceivableLine> = {}): ReceivableLine => ({
  id: "l1",
  kind: "kit",
  designId: "d1",
  kitGroupId: null,
  supplyId: null,
  threadKey: null,
  label: "Hugo Spritz",
  quantity: 125,
  unitCost: 9.55,
  allocatedCost: 22.3,
  alreadyReceived: 0,
  ...over,
});

describe("receiptUnitCost", () => {
  it("is the line's whole cost over what arrived, not what was billed", () => {
    // 100 billed at $3.17 plus $27 of freight = $344. 105 arrived.
    expect(receiptUnitCost(100, 3.17, 27, 105)).toBeCloseTo(3.27619, 5);
    expect(receiptUnitCost(100, 3.17, 27, 100)).toBeCloseTo(3.44, 5);
  });

  it("makes free extras cheapen every unit rather than arriving at zero", () => {
    const billed = receiptUnitCost(50, 10, 0, 50);
    const withExtras = receiptUnitCost(50, 10, 0, 52);
    expect(billed).toBe(10);
    expect(withExtras).toBeLessThan(billed);
    // The money is unchanged: rate x arrived still reconciles to the invoice.
    // Rounding the rate to cents would value this lot at $500.24.
    expect(withExtras * 52).toBeCloseTo(500, 2);
  });

  it("keeps enough precision that a big inexact lot still reconciles", () => {
    // Sanhome's extras make the division inexact by design: 200 billed
    // becomes 210, and the whole line's money has to survive the round trip.
    const rate = receiptUnitCost(200, 3.17, 54.2, 210);
    expect(rate * 210).toBeCloseTo(200 * 3.17 + 54.2, 2);
  });

  it("makes a short shipment dearer per unit, keeping the money in inventory", () => {
    expect(receiptUnitCost(50, 10, 0, 40)).toBe(12.5);
  });

  it("is 0 when nothing arrived, rather than dividing by zero", () => {
    expect(receiptUnitCost(50, 10, 0, 0)).toBe(0);
    expect(receiptUnitCost(50, 10, 0, -3)).toBe(0);
  });
});

describe("lineLandedCost", () => {
  it("is goods plus the allocated share, rounded once", () => {
    expect(lineLandedCost(125, 9.55, 22.3)).toBe(1216.05);
  });
});

describe("stockTargetFor", () => {
  it("sends a canvas home or to Andover", () => {
    const l = { kind: "canvas", designId: "d1", kitGroupId: null, supplyId: null, threadKey: null };
    expect(stockTargetFor(l, "home")).toEqual({ model: "design", id: "d1", field: "canvasPrinted" });
    expect(stockTargetFor(l, "andover")).toEqual({ model: "design", id: "d1", field: "canvasAndover" });
  });

  it("puts a pooled kit bag on the KitGroup, never on a member design", () => {
    const l = { kind: "kit", designId: "d1", kitGroupId: "g1", supplyId: null, threadKey: null };
    expect(stockTargetFor(l, "home")).toEqual({ model: "kitGroup", id: "g1", field: "kitsReady" });
    expect(stockTargetFor(l, "andover")).toEqual({ model: "kitGroup", id: "g1", field: "kitsAndover" });
  });

  it("puts an unpooled kit on the design", () => {
    const l = { kind: "kit", designId: "d1", kitGroupId: null, supplyId: null, threadKey: null };
    expect(stockTargetFor(l, "home")).toEqual({ model: "design", id: "d1", field: "kitsReady" });
  });

  it("routes supplies to the home bin or Andover, never the market tote", () => {
    const l = { kind: "supply", designId: null, kitGroupId: null, supplyId: "s1", threadKey: null };
    expect(stockTargetFor(l, "home")?.field).toBe("quantity");
    expect(stockTargetFor(l, "andover")?.field).toBe("andoverQuantity");
    // marketQuantity is reachable only by an explicit transfer out of home.
    expect(
      [stockTargetFor(l, "home"), stockTargetFor(l, "andover")].map((t) => t?.field),
    ).not.toContain("marketQuantity");
  });

  it("ignores the location for thread, which has no location columns", () => {
    const l = { kind: "thread", designId: null, kitGroupId: null, supplyId: null, threadKey: "909-5" };
    expect(stockTargetFor(l, "home")).toEqual(stockTargetFor(l, "andover"));
    expect(stockTargetFor(l, "home")?.field).toBe("skeins");
  });

  it("returns null for a line with no target at all", () => {
    const l = { kind: "kit", designId: null, kitGroupId: null, supplyId: null, threadKey: null };
    expect(stockTargetFor(l, "home")).toBeNull();
    expect(
      stockTargetFor(
        { kind: "nonsense", designId: "d1", kitGroupId: null, supplyId: null, threadKey: null },
        "home",
      ),
    ).toBeNull();
  });
});

describe("parseThreadKey", () => {
  it("splits a dmc number from its size", () => {
    expect(parseThreadKey("909-5")).toEqual({ dmcNumber: "909", size: 5 });
    expect(parseThreadKey("B5200-5")).toEqual({ dmcNumber: "B5200", size: 5 });
  });

  it("rejects anything that is not <dmc>-<size>", () => {
    expect(parseThreadKey("909")).toBeNull();
    expect(parseThreadKey("909-")).toBeNull();
    expect(parseThreadKey("909-x")).toBeNull();
  });
});

describe("planReceipt", () => {
  it("prices what arrived and names the column it lands in", () => {
    const plan = planReceipt({
      lines: [line()],
      arrived: new Map([["l1", 125]]),
      location: "home",
    });
    expect(plan.problems).toEqual([]);
    expect(plan.lines).toHaveLength(1);
    expect(plan.lines[0].arrived).toBe(125);
    expect(plan.lines[0].difference).toBe(0);
    expect(plan.lines[0].target.field).toBe("kitsReady");
    expect(plan.totalUnits).toBe(125);
    expect(plan.totalCost).toBe(1216.05);
  });

  it("leaves the line's total cost alone when extras arrive, and drops the rate", () => {
    const base = planReceipt({ lines: [line()], arrived: new Map([["l1", 125]]), location: "home" });
    const extra = planReceipt({ lines: [line()], arrived: new Map([["l1", 131]]), location: "home" });
    expect(extra.totalCost).toBe(base.totalCost);
    expect(extra.lines[0].unitCost).toBeLessThan(base.lines[0].unitCost);
    expect(extra.extraLines).toHaveLength(1);
    expect(extra.shortLines).toEqual([]);
  });

  it("flags a short shipment without refusing it outright", () => {
    const plan = planReceipt({ lines: [line()], arrived: new Map([["l1", 100]]), location: "home" });
    expect(plan.problems).toEqual([]);
    expect(plan.shortLines).toHaveLength(1);
    expect(plan.lines[0].difference).toBe(-25);
  });

  it("refuses a line that an earlier receipt already booked", () => {
    const plan = planReceipt({
      lines: [line({ alreadyReceived: 125 })],
      arrived: new Map([["l1", 125]]),
      location: "home",
    });
    expect(plan.lines).toEqual([]);
    expect(plan.problems.join(" ")).toMatch(/already received/);
  });

  it("refuses a line with no target rather than moving stock into nowhere", () => {
    const plan = planReceipt({
      lines: [line({ designId: null })],
      arrived: new Map([["l1", 10]]),
      location: "home",
    });
    expect(plan.lines).toEqual([]);
    expect(plan.problems.join(" ")).toMatch(/no stock target/);
  });

  it("refuses a fractional or negative count", () => {
    for (const n of [12.5, -4]) {
      const plan = planReceipt({ lines: [line()], arrived: new Map([["l1", n]]), location: "home" });
      expect(plan.lines).toEqual([]);
      expect(plan.problems).toHaveLength(1);
    }
  });

  it("omits a line nothing arrived for instead of booking it at zero", () => {
    // Booking 0 would set alreadyReceived and make the line permanently
    // unreceivable when the rest of the shipment turns up.
    const plan = planReceipt({ lines: [line()], arrived: new Map([["l1", 0]]), location: "home" });
    expect(plan.lines).toEqual([]);
    expect(plan.problems).toEqual([]);
    expect(plan.nothingArrived).toEqual(["Hugo Spritz"]);
  });

  it("only receives the lines it was given counts for", () => {
    const plan = planReceipt({
      lines: [line(), line({ id: "l2", label: "Tulips", quantity: 25 })],
      arrived: new Map([["l2", 25]]),
      location: "home",
    });
    expect(plan.lines.map((l) => l.lineId)).toEqual(["l2"]);
    expect(plan.problems).toEqual([]);
  });

  it("complains about a count for a line that is not on the order", () => {
    const plan = planReceipt({
      lines: [line()],
      arrived: new Map([["nope", 5]]),
      location: "home",
    });
    expect(plan.problems.join(" ")).toMatch(/not a line on this order/);
  });

  it("sums cost and units across lines", () => {
    const plan = planReceipt({
      lines: [
        line({ id: "a", quantity: 10, unitCost: 2, allocatedCost: 0 }),
        line({ id: "b", quantity: 5, unitCost: 4, allocatedCost: 1 }),
      ],
      arrived: new Map([
        ["a", 10],
        ["b", 5],
      ]),
      location: "andover",
    });
    expect(plan.totalUnits).toBe(15);
    expect(plan.totalCost).toBe(41);
    expect(plan.lines.every((l) => l.target.field === "kitsAndover")).toBe(true);
  });
});

describe("purchaseOrderStatusAfter", () => {
  it("is 'ordered' while nothing has come", () => {
    expect(purchaseOrderStatusAfter([{ quantity: 10, receivedTotal: 0 }])).toBe("ordered");
    expect(purchaseOrderStatusAfter([])).toBe("ordered");
  });

  it("is 'partial' when some lines are still owed", () => {
    expect(
      purchaseOrderStatusAfter([
        { quantity: 10, receivedTotal: 10 },
        { quantity: 5, receivedTotal: 0 },
      ]),
    ).toBe("partial");
    expect(purchaseOrderStatusAfter([{ quantity: 10, receivedTotal: 4 }])).toBe("partial");
  });

  it("is 'received' once every line is in, extras included", () => {
    expect(
      purchaseOrderStatusAfter([
        { quantity: 10, receivedTotal: 10 },
        { quantity: 5, receivedTotal: 7 },
      ]),
    ).toBe("received");
  });
});

describe("isReceiptLocation", () => {
  it("accepts only home and andover", () => {
    expect(isReceiptLocation("home")).toBe(true);
    expect(isReceiptLocation("andover")).toBe(true);
    expect(isReceiptLocation("market")).toBe(false);
    expect(isReceiptLocation("")).toBe(false);
  });
});
