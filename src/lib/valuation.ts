/**
 * Inventory at cost — the figure Form 1125-A wants for ending inventory.
 *
 * Quantity x price, for everything we hold. The quantities are the columns the
 * app has always counted; the prices come from cost layers (see costing.ts).
 *
 * Two things about this number are worth saying out loud before anybody files
 * it, because both are easy to miss and neither is a bug:
 *
 * 1. THE QUANTITIES ARE LIVE. A cost layer has a date, so `asOf` can exclude
 *    purchases that had not arrived yet, but a stock column does not keep
 *    history — there is no way to ask what `canvasPrinted` was on 31 December.
 *    Run it ON the date, or close enough that nothing has moved, and then SAVE
 *    A SNAPSHOT. After January sales the live number is no longer the year-end
 *    one and never will be again.
 *
 * 2. UNCOVERED UNITS ARE NOT VALUED AT ZERO, they are reported. Stock with no
 *    invoice behind it — canvases we printed before costing began, bags we
 *    packed ourselves, loose thread — has no price here until somebody gives
 *    it one. The total therefore UNDERSTATES inventory while anything is
 *    uncovered, which is the safe direction and a visible one. Filling it in
 *    with a plausible rate would hide the gap inside a number that looks
 *    finished.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import {
  canvasTierFor,
  defaultOpeningUnitCost,
  keyOf,
  round2,
  sourcedCarriesCanvas,
  valueFifo,
  valueNewestFirst,
  weightedAverage,
  type CanvasTier,
  type Costed,
  type ItemKey,
  type Layer,
  type OpeningRateSettings,
} from "./costing";
import { kitStockOf, KIT_GROUP_INCLUDE } from "./kit-pool";

type Db = PrismaClient | Prisma.TransactionClient;

export type ValuationCategory = Costed;

export interface ValuationRow {
  /** keyOf(ItemKey) — stable across runs, used by the CSV and the opening POST. */
  key: string;
  kind: ValuationCategory;
  label: string;
  /** Context for the label: mesh count, pool members, thread size. */
  detail: string | null;

  designId: string | null;
  kitGroupId: string | null;
  supplyId: string | null;
  threadKey: string | null;

  home: number;
  market: number;
  andover: number;
  onHand: number;

  covered: number;
  uncovered: number;

  /** FIFO, oldest layer first — the headline. */
  value: number;
  /** Same units, newest layer first. A check, not an alternative. */
  valueNewestFirst: number;
  /** Weighted average over every layer, for a per-unit sense check. */
  avgUnitCost: number | null;
  /** True when any layer used was an estimate (an opening or adjustment). */
  estimated: boolean;

  /** What "apply the default rate" would write. null = somebody must type one. */
  defaultUnitCost: number | null;
  /**
   * True for a 13ct canvas: the kit arrived finished, so this canvas's cost is
   * already inside the kit row. Valuing it again would double-count it.
   */
  costInKit: boolean;
  note: string | null;
}

export interface CategoryTotal {
  kind: ValuationCategory;
  units: number;
  value: number;
  valueNewestFirst: number;
  uncoveredItems: number;
  uncoveredUnits: number;
}

export interface ValuationReport {
  asOf: string;
  rows: ValuationRow[];
  byCategory: CategoryTotal[];
  total: number;
  totalNewestFirst: number;
  uncoveredItems: number;
  uncoveredUnits: number;
  /** Things deliberately left out, so the total can be explained. */
  exclusions: string[];
  warnings: string[];
}

/**
 * End of the chosen day, in local time.
 *
 * A bare `new Date("2026-12-31")` is midnight UTC, which is 31 Dec 19:00 in
 * Boston — it would drop anything received on the 31st itself, and on a tax
 * return that is the one day you cannot afford to lose.
 */
export function parseAsOf(raw: string | null): Date | null {
  if (!raw) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d), 23, 59, 59, 999);
  return Number.isNaN(date.getTime()) ? null : date;
}

/* -------------------------------------------------------------------------- */
/* Pure summary                                                               */
/* -------------------------------------------------------------------------- */

const CATEGORIES: ValuationCategory[] = ["canvas", "kit", "thread", "supply"];

/**
 * Roll rows up by category and overall.
 *
 * A row with `costInKit` contributes its UNITS but no value and no uncovered
 * count: the units are real and worth seeing on the page, the cost is counted
 * once, on the kit row. Counting it as uncovered instead would put 1,047 intro
 * canvases at the top of the "needs a cost" list and invite somebody to price
 * them a second time.
 */
export function summarise(rows: ValuationRow[]): {
  byCategory: CategoryTotal[];
  total: number;
  totalNewestFirst: number;
  uncoveredItems: number;
  uncoveredUnits: number;
} {
  const byCategory: CategoryTotal[] = CATEGORIES.map((kind) => {
    const mine = rows.filter((r) => r.kind === kind);
    return {
      kind,
      units: mine.reduce((s, r) => s + r.onHand, 0),
      value: round2(mine.reduce((s, r) => s + r.value, 0)),
      valueNewestFirst: round2(mine.reduce((s, r) => s + r.valueNewestFirst, 0)),
      uncoveredItems: mine.filter((r) => r.uncovered > 0).length,
      uncoveredUnits: mine.reduce((s, r) => s + r.uncovered, 0),
    };
  });

  return {
    byCategory,
    total: round2(byCategory.reduce((s, c) => s + c.value, 0)),
    totalNewestFirst: round2(byCategory.reduce((s, c) => s + c.valueNewestFirst, 0)),
    uncoveredItems: byCategory.reduce((s, c) => s + c.uncoveredItems, 0),
    uncoveredUnits: byCategory.reduce((s, c) => s + c.uncoveredUnits, 0),
  };
}

export function toCsv(report: ValuationReport): string {
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = [
    "category", "item", "detail", "home", "market", "andover", "on_hand",
    "covered", "uncovered", "fifo_value", "value_newest_first",
    "avg_unit_cost", "estimated", "cost_in_kit", "note",
  ];
  const lines = [head.join(",")];
  for (const r of report.rows) {
    lines.push([
      r.kind, r.label, r.detail ?? "", r.home, r.market, r.andover, r.onHand,
      r.covered, r.uncovered, r.value.toFixed(2), r.valueNewestFirst.toFixed(2),
      r.avgUnitCost == null ? "" : r.avgUnitCost.toFixed(4),
      r.estimated ? "yes" : "", r.costInKit ? "yes" : "", r.note ?? "",
    ].map(esc).join(","));
  }
  lines.push("");
  for (const c of report.byCategory) {
    lines.push([`TOTAL ${c.kind}`, "", "", "", "", "", c.units, "", c.uncoveredUnits, c.value.toFixed(2), c.valueNewestFirst.toFixed(2)].map(esc).join(","));
  }
  lines.push(["GRAND TOTAL", "", "", "", "", "", "", "", report.uncoveredUnits, report.total.toFixed(2), report.totalNewestFirst.toFixed(2)].map(esc).join(","));
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* Layer loading                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Every layer at or before `asOf`, grouped by the thing it prices.
 *
 * `layersFor()` reads one item at a time, which is the right shape for a single
 * design and the wrong one here: ~250 rows means ~250 sequential round trips to
 * a database in another building, the same latency that used to kill the Ticket
 * Tailor sync. One query, grouped in memory, is the same answer.
 */
export async function loadLayerIndex(db: Db, asOf?: Date): Promise<Map<string, Layer[]>> {
  const rows = await db.costLayer.findMany({
    where: asOf ? { receivedAt: { lte: asOf } } : {},
    orderBy: { receivedAt: "asc" },
  });
  const out = new Map<string, Layer[]>();
  for (const r of rows) {
    const k = keyOf({
      kind: r.kind as Costed,
      designId: r.designId,
      kitGroupId: r.kitGroupId,
      supplyId: r.supplyId,
      threadKey: r.threadKey,
    });
    const list = out.get(k) ?? [];
    list.push({
      id: r.id,
      quantity: r.quantity,
      remaining: r.remaining,
      landedUnitCost: r.landedUnitCost,
      receivedAt: r.receivedAt,
      estimated: r.estimated,
    });
    out.set(k, list);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Row building                                                               */
/* -------------------------------------------------------------------------- */

interface RowInput {
  itemKey: ItemKey;
  label: string;
  detail?: string | null;
  home: number;
  market: number;
  andover: number;
  defaultUnitCost?: number | null;
  costInKit?: boolean;
  note?: string | null;
}

function buildRow(input: RowInput, layers: Layer[]): ValuationRow {
  const onHand = input.home + input.market + input.andover;
  const k = input.itemKey;

  if (input.costInKit) {
    return {
      key: keyOf(k), kind: k.kind, label: input.label, detail: input.detail ?? null,
      designId: k.designId ?? null, kitGroupId: k.kitGroupId ?? null,
      supplyId: k.supplyId ?? null, threadKey: k.threadKey ?? null,
      home: input.home, market: input.market, andover: input.andover, onHand,
      covered: onHand, uncovered: 0,
      value: 0, valueNewestFirst: 0, avgUnitCost: null, estimated: false,
      defaultUnitCost: null, costInKit: true, note: input.note ?? null,
    };
  }

  const fifo = valueFifo(onHand, layers);
  const newest = valueNewestFirst(onHand, layers);
  return {
    key: keyOf(k), kind: k.kind, label: input.label, detail: input.detail ?? null,
    designId: k.designId ?? null, kitGroupId: k.kitGroupId ?? null,
    supplyId: k.supplyId ?? null, threadKey: k.threadKey ?? null,
    home: input.home, market: input.market, andover: input.andover, onHand,
    covered: fifo.coveredUnits, uncovered: fifo.uncoveredUnits,
    value: fifo.value, valueNewestFirst: newest.value,
    avgUnitCost: weightedAverage(layers),
    estimated: fifo.estimated,
    defaultUnitCost: input.defaultUnitCost ?? null,
    costInKit: false,
    note: input.note ?? null,
  };
}

const TIER_LABEL: Record<CanvasTier, string> = {
  XS: "XS", Small: "Small", Medium: "Medium", Large: "Large", XL: "XL",
};

/* -------------------------------------------------------------------------- */
/* The report                                                                 */
/* -------------------------------------------------------------------------- */

export async function buildValuation(db: Db, asOf: Date): Promise<ValuationReport> {
  const settings = await db.pricingSettings.findUnique({ where: { id: "default" } });
  const rates: OpeningRateSettings = settings ?? {
    skeinCost: 1.25, kitHardwareCost: 0.75,
    canvasCostXS: 3, canvasCostSmall: 4, canvasCostMedium: 5, canvasCostLarge: 6, canvasCostXL: 6,
    xsMaxArea: 9, smallMaxArea: 12, mediumMaxArea: 20, largeMaxArea: 30,
  };

  const layerIndex = await loadLayerIndex(db, asOf);
  const layersOf = (k: ItemKey) => layerIndex.get(keyOf(k)) ?? [];

  const rows: ValuationRow[] = [];
  const warnings: string[] = [];

  /* --- designs: canvases, and kits that are not pooled -------------------- */

  const designs = await db.design.findMany({
    where: { deletedAt: null, printVersionOf: null },
    select: {
      id: true, name: true, meshCount: true, archivedAt: true,
      widthInches: true, heightInches: true, kitSkeinCount: true,
      canvasPrinted: true, marketCanvasPrinted: true, canvasAndover: true,
      kitsReady: true, marketKitsReady: true, kitsAndover: true,
      kitGroupId: true,
      ...KIT_GROUP_INCLUDE,
    },
    orderBy: { name: "asc" },
  });

  for (const d of designs) {
    const mesh = d.meshCount ?? null;
    const meshLabel = mesh ? `${mesh}ct` : "mesh unknown";
    const archived = d.archivedAt ? " · archived" : "";

    /* canvases */
    const canvasHome = d.canvasPrinted;
    const canvasOnHand = canvasHome + d.marketCanvasPrinted + d.canvasAndover;
    if (canvasOnHand > 0) {
      const key: ItemKey = { kind: "canvas", designId: d.id };
      const layers = layersOf(key);
      const area =
        d.widthInches > 0 && d.heightInches > 0 ? d.widthInches * d.heightInches : null;
      const sourced = sourcedCarriesCanvas(mesh);

      // A sourced design with its OWN canvas layers is a real purchase of bare
      // canvas, so it is valued like any other — but it also means the "arrives
      // finished" assumption no longer holds for it, and saying so is cheaper
      // than silently picking one of the two readings.
      const sourcedButInvoiced = sourced && layers.length > 0;
      if (sourcedButInvoiced) {
        warnings.push(
          `${d.name} is 13ct (kits arrive finished) but has ${layers.length} canvas cost layer(s) of its own. Its canvases are valued here AND its kits are valued separately — check the invoice before trusting the total.`,
        );
      }

      rows.push(
        buildRow(
          {
            itemKey: key,
            label: d.name,
            detail: `${meshLabel}${area ? ` · ${TIER_LABEL[canvasTierFor(area, rates)]} (${round2(area)} in²)` : ""}${archived}`,
            home: canvasHome,
            market: d.marketCanvasPrinted,
            andover: d.canvasAndover,
            defaultUnitCost: defaultOpeningUnitCost({ kind: "canvas", areaSqIn: area }, rates),
            costInKit: sourced && !sourcedButInvoiced,
            note:
              sourced && !sourcedButInvoiced
                ? "Cost is inside the finished intro kit — counted on the kit row, not here"
                : null,
          },
          layers,
        ),
      );
    }

    /* kits — pooled stock is reported on the group, below */
    if (d.kitGroupId) continue;
    const kits = kitStockOf(d);
    if (kits.total <= 0) continue;
    const key: ItemKey = { kind: "kit", designId: d.id };
    rows.push(
      buildRow(
        {
          itemKey: key,
          label: d.name,
          detail: `${meshLabel} · ${d.kitSkeinCount || "?"} skeins/bag${archived}`,
          home: kits.home,
          market: kits.market,
          andover: kits.andover,
          defaultUnitCost: sourcedCarriesCanvas(mesh)
            ? null
            : defaultOpeningUnitCost({ kind: "kit", skeinCount: d.kitSkeinCount }, rates),
          note: sourcedCarriesCanvas(mesh)
            ? "Finished intro kit bought as one unit — canvas included"
            : null,
        },
        layersOf(key),
      ),
    );
  }

  /* --- 13ct count drift: the two columns are the same physical bag -------- */

  for (const d of designs) {
    if (!sourcedCarriesCanvas(d.meshCount)) continue;
    const canvas = d.canvasPrinted + d.marketCanvasPrinted + d.canvasAndover;
    const kits = d.kitsReady + d.marketKitsReady + d.kitsAndover;
    if (canvas !== kits) {
      warnings.push(
        `${d.name}: ${canvas} canvases vs ${kits} kits. A 13ct intro kit is one object counted in both columns, so they should agree — the kit count is the one valued here, and the difference of ${Math.abs(canvas - kits)} is worth a physical check.`,
      );
    }
  }

  /* --- shared kit pools --------------------------------------------------- */

  const groups = await db.kitGroup.findMany({
    select: {
      id: true, name: true, contents: true,
      kitsReady: true, marketKitsReady: true, kitsAndover: true,
      designs: { select: { name: true, kitSkeinCount: true }, orderBy: { name: "asc" } },
    },
    orderBy: { name: "asc" },
  });

  for (const g of groups) {
    const total = g.kitsReady + g.marketKitsReady + g.kitsAndover;
    if (total <= 0) continue;
    const key: ItemKey = { kind: "kit", kitGroupId: g.id };
    // Members are required to have matching colour sets, so any member's skein
    // count describes the bag. Take the largest in case one is stale at 0.
    const skeins = Math.max(0, ...g.designs.map((m) => m.kitSkeinCount));
    rows.push(
      buildRow(
        {
          itemKey: key,
          label: `${g.name} (shared bags)`,
          detail: `${skeins || "?"} skeins/bag · ${g.designs.map((m) => m.name).join(", ")}`,
          home: g.kitsReady,
          market: g.marketKitsReady,
          andover: g.kitsAndover,
          defaultUnitCost: defaultOpeningUnitCost({ kind: "kit", skeinCount: skeins }, rates),
          note: "One pool of interchangeable bags — counted once, not once per member",
        },
        layersOf(key),
      ),
    );
  }

  /* --- kit thread (InventoryItem) ----------------------------------------- */

  const threads = await db.inventoryItem.findMany({
    where: { skeins: { gt: 0 } },
    orderBy: [{ dmcNumber: "asc" }, { size: "asc" }],
  });
  for (const t of threads) {
    const threadKey = `${t.dmcNumber}-${t.size}`;
    const key: ItemKey = { kind: "thread", threadKey };
    rows.push(
      buildRow(
        {
          itemKey: key,
          label: `DMC ${t.dmcNumber}`,
          detail: `Size ${t.size} · kit thread`,
          home: t.skeins,
          market: 0,
          andover: 0,
          defaultUnitCost: defaultOpeningUnitCost({ kind: "thread" }, rates),
        },
        layersOf(key),
      ),
    );
  }

  /* --- supplies (including the retail thread bin) ------------------------- */

  const supplies = await db.supply.findMany({ orderBy: { name: "asc" } });
  for (const s of supplies) {
    const total = s.quantity + s.marketQuantity + s.andoverQuantity;
    if (total <= 0) continue;
    const key: ItemKey = { kind: "supply", supplyId: s.id };
    const looseThread = s.dmcNumber != null;
    rows.push(
      buildRow(
        {
          itemKey: key,
          label: s.name,
          detail: looseThread ? `DMC ${s.dmcNumber} · Size ${s.threadSize ?? "?"} · retail bin` : s.sku || null,
          home: s.quantity,
          market: s.marketQuantity,
          andover: s.andoverQuantity,
          defaultUnitCost: defaultOpeningUnitCost({ kind: "supply", looseThread }, rates),
          note: looseThread ? "Retail thread — a separate pile from kit thread, on purpose" : null,
        },
        layersOf(key),
      ),
    );
  }

  const summary = summarise(rows);

  const bobbins = await db.bobbinInventory.aggregate({ _sum: { count: true } });
  const exclusions = [
    `Bobbins (${bobbins._sum.count ?? 0} on hand) are left out: a bobbin is wound from a skein that is still counted in kit thread, so valuing both would count the same thread twice.`,
    "Work in progress is left out: there is no column for a half-packed kit.",
    "Deleted designs and print-version duplicates are left out.",
  ];

  if (summary.uncoveredUnits > 0) {
    warnings.push(
      `${summary.uncoveredUnits} unit(s) across ${summary.uncoveredItems} item(s) have no cost layer, so they contribute $0. The total is an UNDERSTATEMENT until each is either invoiced or given an opening cost.`,
    );
  }
  if (summary.total !== summary.totalNewestFirst) {
    warnings.push(
      `Pricing the same stock from the newest layers instead of the oldest gives $${summary.totalNewestFirst.toFixed(2)} (a $${Math.abs(round2(summary.totalNewestFirst - summary.total)).toFixed(2)} spread). Layers are never consumed here, so FIFO reaches for the oldest price first; where costs have risen that is the low end.`,
    );
  }

  return {
    asOf: asOf.toISOString().slice(0, 10),
    rows,
    ...summary,
    exclusions,
    warnings,
  };
}
