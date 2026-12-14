import { describe, it, expect } from "vitest";
import { buildValuation, parseAsOf, summarise, toCsv, type ValuationRow } from "./valuation";
import { businessToday } from "./business-day";

const row = (over: Partial<ValuationRow>): ValuationRow => ({
  key: "canvas:x",
  kind: "canvas",
  label: "X",
  detail: null,
  designId: "x",
  kitGroupId: null,
  supplyId: null,
  threadKey: null,
  home: 0,
  market: 0,
  andover: 0,
  onHand: 0,
  covered: 0,
  uncovered: 0,
  value: 0,
  valueNewestFirst: 0,
  avgUnitCost: null,
  estimated: false,
  defaultUnitCost: null,
  note: null,
  ...over,
});

describe("summarise", () => {
  it("totals by category and overall", () => {
    const rows = [
      row({ kind: "canvas", key: "canvas:a", onHand: 60, value: 240, valueNewestFirst: 240 }),
      row({ kind: "canvas", key: "canvas:b", onHand: 40, value: 160, valueNewestFirst: 170 }),
      row({ kind: "kit", key: "kit:a", onHand: 10, value: 45, valueNewestFirst: 45 }),
      row({ kind: "thread", key: "thread:909-5", onHand: 100, value: 125, valueNewestFirst: 125 }),
      row({ kind: "supply", key: "supply:a", onHand: 245, value: 300, valueNewestFirst: 300 }),
    ];
    const s = summarise(rows);
    expect(s.byCategory.find((c) => c.kind === "canvas")).toMatchObject({ units: 100, value: 400 });
    expect(s.total).toBe(870);
    expect(s.totalNewestFirst).toBe(880);
  });

  it("always reports all four categories, even empty ones", () => {
    const s = summarise([]);
    expect(s.byCategory.map((c) => c.kind)).toEqual(["canvas", "kit", "thread", "supply"]);
    expect(s.total).toBe(0);
  });

  it("counts uncovered items and units separately", () => {
    // Two items short is a different problem from 500 units short, and the
    // page offers a different fix for each.
    const rows = [
      row({ key: "canvas:a", onHand: 60, uncovered: 60 }),
      row({ key: "canvas:b", onHand: 40, covered: 40 }),
      row({ kind: "supply", key: "supply:a", onHand: 500, uncovered: 440, value: 60 }),
    ];
    const s = summarise(rows);
    expect(s.uncoveredItems).toBe(2);
    expect(s.uncoveredUnits).toBe(500);
  });

  it("adds both halves of a 13ct design, because they are two objects", () => {
    // The canvas is Sanhome's and the thread bag is DFS's. They are counted in
    // two columns because two things were bought, so the total is their sum --
    // this used to zero the canvas half on the theory that the kit arrived
    // finished, which understated the intro designs by the whole canvas cost.
    const rows = [
      row({ key: "canvas:duck", onHand: 119, value: 409.36, valueNewestFirst: 409.36 }),
      row({ kind: "kit", key: "kit:duck", onHand: 119, value: 487.9, valueNewestFirst: 487.9 }),
    ];
    const s = summarise(rows);
    expect(s.byCategory.find((c) => c.kind === "canvas")!.value).toBe(409.36);
    expect(s.byCategory.find((c) => c.kind === "kit")!.value).toBe(487.9);
    expect(s.uncoveredItems).toBe(0);
    expect(s.total).toBe(897.26);
  });
});

describe("parseAsOf", () => {
  it("takes the END of the chosen day in Boston, wherever it runs", () => {
    // Asserted as an absolute instant, because that is the whole bug: this
    // used to build 23:59:59.999 on the HOST clock, which on the UTC
    // production server is 18:59:59 Eastern.
    expect(parseAsOf("2026-12-31")!.toISOString()).toBe("2027-01-01T04:59:59.999Z");
  });

  it("includes a layer received late on the 31st and excludes one from 1 January", () => {
    // The two instants a year-end count has to tell apart. `loadLayerIndex`
    // filters `receivedAt <= asOf`, so these comparisons are the filter.
    const asOf = parseAsOf("2026-12-31")!;
    const lateOnTheThirtyFirst = new Date("2027-01-01T04:30:00.000Z"); // 23:30 Eastern, 31 Dec
    const earlyOnNewYearsDay = new Date("2027-01-01T05:30:00.000Z"); //  00:30 Eastern, 1 Jan

    expect(lateOnTheThirtyFirst <= asOf).toBe(true);
    expect(earlyOnNewYearsDay <= asOf).toBe(false);
  });

  it("includes an opening layer written in the Boston evening", () => {
    // The live failure: 68 loose-thread layers written just after 19:00
    // Eastern on 13 Dec 2026 carried a 14 Dec UTC timestamp, fell outside
    // asOf=2026-12-13, and took $3,088.75 of thread off the report.
    const asOf = parseAsOf("2026-12-13")!;
    expect(new Date("2026-12-14T00:05:00.000Z") <= asOf).toBe(true);
  });

  it("defaults to the end of today in Boston", () => {
    expect(parseAsOf(null)!.getTime()).toBe(parseAsOf(businessToday())!.getTime());
    expect(parseAsOf("")!.getTime()).toBe(parseAsOf(businessToday())!.getTime());
    expect(parseAsOf("  ")!.getTime()).toBe(parseAsOf(businessToday())!.getTime());
  });

  it("refuses anything that is not a plain date", () => {
    expect(parseAsOf("31/12/2026")).toBeNull();
    expect(parseAsOf("2026-12-31T00:00:00Z")).toBeNull();
    expect(parseAsOf("last tuesday")).toBeNull();
  });
});

describe("toCsv", () => {
  const report = {
    asOf: "2026-12-31",
    rows: [
      row({ key: "canvas:a", label: 'Lobster, 8.5" ("big")', onHand: 60, covered: 60, value: 240, valueNewestFirst: 240, avgUnitCost: 4 }),
    ],
    byCategory: summarise([row({ onHand: 60, value: 240, valueNewestFirst: 240 })]).byCategory,
    total: 240,
    totalNewestFirst: 240,
    uncoveredItems: 0,
    uncoveredUnits: 0,
    exclusions: [],
    warnings: [],
  };

  it("quotes a label containing commas and quotes", () => {
    const csv = toCsv(report);
    expect(csv).toContain('"Lobster, 8.5"" (""big"")"');
  });

  it("ends with the category totals and a grand total", () => {
    const csv = toCsv(report).split("\n");
    expect(csv[0].startsWith("category,item")).toBe(true);
    expect(csv[csv.length - 1]).toContain("GRAND TOTAL");
    expect(csv[csv.length - 1]).toContain("240.00");
  });
});

/* -------------------------------------------------------------------------- */
/* buildValuation, against a stub                                             */
/* -------------------------------------------------------------------------- */

interface StubOpts {
  designs?: Record<string, unknown>[];
  groups?: Record<string, unknown>[];
  layers?: Record<string, unknown>[];
  threads?: Record<string, unknown>[];
  supplies?: Record<string, unknown>[];
}

const design = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  name: "Design",
  meshCount: 18,
  archivedAt: null,
  widthInches: 2.5,
  heightInches: 7,
  kitSkeinCount: 3,
  canvasPrinted: 0,
  marketCanvasPrinted: 0,
  canvasAndover: 0,
  kitsReady: 0,
  marketKitsReady: 0,
  kitsAndover: 0,
  kitGroupId: null,
  kitGroup: null,
  ...over,
});

const costLayer = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  kind: "canvas",
  designId: null,
  kitGroupId: null,
  supplyId: null,
  threadKey: null,
  quantity: 0,
  remaining: 0,
  landedUnitCost: 0,
  receivedAt: new Date("2026-06-01"),
  estimated: false,
  ...over,
});

// Minimal stand-in for the queries buildValuation makes, so the rules that
// matter can be tested without a database.
const stub = (o: StubOpts) =>
  ({
    pricingSettings: { findUnique: async () => null },
    costLayer: {
      findMany: async ({ where }: { where?: { receivedAt?: { lte: Date } } }) =>
        (o.layers ?? []).filter(
          (l) => !where?.receivedAt?.lte || (l.receivedAt as Date) <= where.receivedAt.lte,
        ),
    },
    design: { findMany: async () => o.designs ?? [] },
    kitGroup: { findMany: async () => o.groups ?? [] },
    inventoryItem: { findMany: async () => o.threads ?? [] },
    supply: { findMany: async () => o.supplies ?? [] },
    bobbinInventory: { aggregate: async () => ({ _sum: { count: 0 } }) },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;

const asOf = new Date("2026-12-31T23:59:59");

describe("buildValuation", () => {
  it("values canvases FIFO and reports the units no layer reaches", async () => {
    const r = await buildValuation(
      stub({
        designs: [design({ id: "lob", name: "Lobster", canvasPrinted: 60, canvasAndover: 90 })],
        layers: [costLayer({ kind: "canvas", designId: "lob", quantity: 100, remaining: 100, landedUnitCost: 4 })],
      }),
      asOf,
    );
    const got = r.rows.find((x) => x.key === "canvas:lob")!;
    expect(got.onHand).toBe(150);
    expect(got.covered).toBe(100);
    expect(got.uncovered).toBe(50);
    expect(got.value).toBe(400); // the 50 uncovered are NOT valued
    expect(r.total).toBe(400);
  });

  it("excludes a layer received after the date", async () => {
    const r = await buildValuation(
      stub({
        designs: [design({ id: "a", canvasPrinted: 10 })],
        layers: [
          costLayer({ kind: "canvas", designId: "a", quantity: 10, remaining: 10, landedUnitCost: 5, receivedAt: new Date("2027-01-15") }),
        ],
      }),
      asOf,
    );
    expect(r.rows.find((x) => x.key === "canvas:a")!.value).toBe(0);
    expect(r.rows.find((x) => x.key === "canvas:a")!.uncovered).toBe(10);
  });

  it("values a 13ct design's canvas and kit from their own layers", async () => {
    const r = await buildValuation(
      stub({
        designs: [
          design({
            id: "duck",
            name: "Duck Intro Kit",
            meshCount: 13,
            canvasPrinted: 23,
            marketCanvasPrinted: 5,
            canvasAndover: 91,
            kitsReady: 114,
            marketKitsReady: 5,
          }),
        ],
        layers: [
          costLayer({ kind: "canvas", designId: "duck", quantity: 150, remaining: 150, landedUnitCost: 3.44 }),
          costLayer({ kind: "kit", designId: "duck", quantity: 150, remaining: 150, landedUnitCost: 4.1 }),
        ],
      }),
      asOf,
    );
    const canvas = r.rows.find((x) => x.kind === "canvas")!;
    const kit = r.rows.find((x) => x.kind === "kit")!;
    expect(canvas.onHand).toBe(119);
    expect(canvas.value).toBeCloseTo(119 * 3.44, 2);
    expect(canvas.uncovered).toBe(0);
    expect(kit.value).toBeCloseTo(119 * 4.1, 2);
    expect(r.total).toBeCloseTo(119 * 7.54, 2);
  });

  it("does not treat a 13ct design's unequal columns as a problem", async () => {
    // 120 canvases against 74 bags is an ordinary stock position once the two
    // come from two suppliers: you can print canvas without packing thread.
    // It used to be warned about, on the theory that they were one object.
    const r = await buildValuation(
      stub({
        designs: [
          design({ id: "p", name: "Pretzel Intro Kit", meshCount: 13, canvasPrinted: 120, kitsReady: 74 }),
        ],
      }),
      asOf,
    );
    expect(r.warnings.some((w) => w.includes("Pretzel"))).toBe(false);
    expect(r.rows.find((x) => x.kind === "canvas")!.onHand).toBe(120);
    expect(r.rows.find((x) => x.kind === "kit")!.onHand).toBe(74);
  });

  it("offers a default canvas rate on a 13ct design, so it can be priced", async () => {
    // It used to refuse one, because pricing an intro canvas was double
    // counting. Now a 13ct canvas with no invoice is an opening layer like
    // any other canvas.
    const r = await buildValuation(
      stub({
        designs: [
          design({ id: "h", name: "Heart Intro Kit", meshCount: 13, canvasPrinted: 10, widthInches: 5, heightInches: 7 }),
        ],
      }),
      asOf,
    );
    const canvas = r.rows.find((x) => x.kind === "canvas")!;
    expect(canvas.uncovered).toBe(10);
    expect(canvas.defaultUnitCost).not.toBeNull();
  });

  it("reports a shared pool once, not once per member", async () => {
    // The whole reason kit stock cannot be mirrored onto members: 3 bags on
    // two designs must not read as 6.
    const group = {
      id: "g1",
      name: "Street Sign - Large",
      contents: null,
      kitsReady: 0,
      marketKitsReady: 3,
      kitsAndover: 89,
      kitRestockTarget: null,
      _count: { designs: 2 },
    };
    const r = await buildValuation(
      stub({
        designs: [
          design({ id: "boy", name: "Boylston St", kitGroupId: "g1", kitGroup: group, canvasPrinted: 5 }),
          design({ id: "new", name: "Newbury Street", kitGroupId: "g1", kitGroup: group, canvasPrinted: 7 }),
        ],
        groups: [{ ...group, designs: [{ name: "Boylston St", kitSkeinCount: 3 }, { name: "Newbury Street", kitSkeinCount: 3 }] }],
        layers: [costLayer({ kind: "kit", kitGroupId: "g1", quantity: 92, remaining: 92, landedUnitCost: 4.5 })],
      }),
      asOf,
    );
    const kitRows = r.rows.filter((x) => x.kind === "kit");
    expect(kitRows).toHaveLength(1);
    expect(kitRows[0].kitGroupId).toBe("g1");
    expect(kitRows[0].onHand).toBe(92);
    expect(kitRows[0].value).toBe(414);
    // Canvases stay per design: only the thread is interchangeable.
    expect(r.rows.filter((x) => x.kind === "canvas")).toHaveLength(2);
  });

  it("keeps a design's own kit layer off the pool and vice versa", async () => {
    const r = await buildValuation(
      stub({
        designs: [design({ id: "solo", name: "Solo", kitsReady: 4 })],
        groups: [{ id: "g1", name: "Pool", contents: null, kitsReady: 4, marketKitsReady: 0, kitsAndover: 0, designs: [{ name: "A", kitSkeinCount: 2 }] }],
        layers: [
          costLayer({ kind: "kit", designId: "solo", quantity: 4, remaining: 4, landedUnitCost: 10 }),
          costLayer({ kind: "kit", kitGroupId: "g1", quantity: 4, remaining: 4, landedUnitCost: 20 }),
        ],
      }),
      asOf,
    );
    expect(r.rows.find((x) => x.designId === "solo" && x.kind === "kit")!.value).toBe(40);
    expect(r.rows.find((x) => x.kitGroupId === "g1")!.value).toBe(80);
  });

  it("skips anything with nothing on hand", async () => {
    const r = await buildValuation(
      stub({
        designs: [design({ id: "empty", name: "Empty" })],
        supplies: [{ id: "s", name: "Retired bag", sku: null, dmcNumber: null, threadSize: null, quantity: 0, marketQuantity: 0, andoverQuantity: 0 }],
      }),
      asOf,
    );
    expect(r.rows).toHaveLength(0);
    expect(r.total).toBe(0);
  });

  it("suggests a default rate per kind, and none where it cannot", async () => {
    const r = await buildValuation(
      stub({
        designs: [
          design({ id: "c", name: "Comm Ave", canvasPrinted: 3, kitsReady: 2, kitSkeinCount: 2 }),
        ],
        threads: [{ dmcNumber: "909", size: 5, skeins: 40 }],
        supplies: [
          { id: "nm", name: "Needle Minder", sku: "NM-1", dmcNumber: null, threadSize: null, quantity: 30, marketQuantity: 0, andoverQuantity: 0 },
          { id: "th", name: "909 Thread", sku: "DMC-5-909", dmcNumber: "909", threadSize: 5, quantity: 12, marketQuantity: 0, andoverQuantity: 0 },
        ],
      }),
      asOf,
    );
    const by = (k: string) => r.rows.find((x) => x.key === k)!;
    expect(by("canvas:c").defaultUnitCost).toBe(5); // 2.5 x 7 = 17.5 in2 -> Medium
    expect(by("kit:c").defaultUnitCost).toBe(3.25); // 2 x 1.25 + 0.75
    expect(by("thread:909-5").defaultUnitCost).toBe(1.25);
    expect(by("supply:th").defaultUnitCost).toBe(1.25); // loose thread
    expect(by("supply:nm").defaultUnitCost).toBeNull(); // bought in; needs an invoice
  });

  it("splits each row across the three locations", async () => {
    const r = await buildValuation(
      stub({
        supplies: [
          { id: "pb", name: "Project Bag", sku: null, dmcNumber: null, threadSize: null, quantity: 0, marketQuantity: 10, andoverQuantity: 245 },
        ],
      }),
      asOf,
    );
    expect(r.rows[0]).toMatchObject({ home: 0, market: 10, andover: 245, onHand: 255 });
  });
});
