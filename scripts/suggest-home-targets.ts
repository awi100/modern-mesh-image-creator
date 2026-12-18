/**
 * How much of each thing to keep at HOME, sized from what actually sells.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/suggest-home-targets.ts
 *   ... --csv=/tmp/targets.csv       also write the whole table out
 *   ... --write                     store the suggestions as restock targets
 *   ... --undo --write              clear every stored target back to default
 *   ... --weeks=16                   how many complete weeks of history to read
 *   ... --cover=3                    weeks of cover to size for
 *
 * The question this answers is NOT "what sells best" — it is "what has to be
 * on the shelf so that nothing ever runs out between trips to Andover".
 *
 * WHAT DRAWS ON HOME, AND WHAT DOES NOT. Per CLAUDE.md, an online order takes
 * home stock first and falls back to Andover; a POS sale takes the MARKET TOTE
 * and falls back to Andover, never touching home; a sip-and-stitch always
 * takes home. So the demand series here is every NON-POS order — and
 * deliberately every `kind`, not just retail. `retailDemandWhere` exists to
 * stop a wholesale order reading as fresh retail demand when FORECASTING, and
 * that is right; but a 30-unit wholesale order empties the shelf exactly like
 * 30 retail ones, and this is a shelf question. Sizing it on retail alone
 * would promise a service level the non-retail draws then break.
 *
 * THE HORIZON. Andover is about a fortnight away, so home has to survive a
 * two-week cycle — plus a week, because a trip slips and the whole point is
 * not to be forced into one. Hence three weeks of cover by default.
 *
 * THE BUFFER. Mean demand over three weeks is a coin flip: half the time you
 * run out. The buffer is `Z` standard deviations of three-week demand, taken
 * as the LARGER of the observed week-to-week spread and the Poisson spread
 * sqrt(mu). The Poisson floor matters for slow movers: a design that sells
 * 0,0,1,0,2 has a tiny observed sigma over a short series, which would hand it
 * a buffer of nothing when its demand is lumpy by nature.
 *
 * THE RATE. `max(recent, baseline)`, never the average of the two. If the last
 * month is running hotter than the quarter, the last month is what the shelf
 * has to survive; if it is quieter, the quarter is the safer bet. This is the
 * same reasoning market-prep.ts uses for the tote — size on the busiest, not
 * the average, because the sample is small and any time we sold out the record
 * understates what demand really was.
 *
 * WHAT THIS DOES NOT COVER: a sip-and-stitch. The Aeronaut event took 52
 * canvases and 53 kits out of home in one night, which is more than any design
 * sells online in a quarter. No standing buffer absorbs that and it would be
 * daft to try — events are known weeks ahead, so they are a planned pull on
 * top of the target, not a reason to raise it. The report calls them out
 * separately.
 */

import { prisma } from "../src/lib/prisma";
import { businessDayOf } from "../src/lib/business-day";
import { isPosSource } from "../src/lib/shopify";
import { defaultSupplyTarget, TARGET_FOR } from "../src/lib/stock-targets";


const argv = process.argv.slice(2);
const num = (name: string, fallback: number) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  const n = hit ? Number(hit.slice(name.length + 3)) : NaN;
  return Number.isFinite(n) ? n : fallback;
};
const opt = (name: string) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

/** How many complete weeks of history to read. */
const WEEKS = num("weeks", 16);
/** Weeks of cover: the pickup cycle plus slack for a trip that slips. */
const COVER_WEEKS = num("cover", 3);
/** How many of the most recent weeks count as "now". */
const RECENT_WEEKS = num("recent", 4);
/** Standard deviations of buffer. 2.0 is roughly a 98% week. */
const Z = num("z", 2);

/** Apply the suggestions. Without it this script only reads and reports. */
const WRITE = argv.includes("--write");
/** Put every target back to the house default, undoing a --write. */
const UNDO = argv.includes("--undo");

const WEEK_MS = 7 * 86400000;

/** Monday of the Boston week an instant falls in, as YYYY-MM-DD. */
function mondayOf(d: Date): string {
  const [y, m, dd] = businessDayOf(d).split("-").map(Number);
  const utc = Date.UTC(y, m - 1, dd);
  const back = (new Date(utc).getUTCDay() + 6) % 7;
  return new Date(utc - back * WEEK_MS / 7).toISOString().slice(0, 10);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Weeks with no sale at the end of the series. */
function quietWeeks(weekly: number[]): number {
  let n = 0;
  for (let i = weekly.length - 1; i >= 0 && weekly[i] === 0; i--) n++;
  return n;
}

/** Past this many silent weeks an item is dormant, not slow. */
const DORMANT_AFTER = 6;

interface Sized {
  recentRate: number;
  baseRate: number;
  rate: number;
  peak: number;
  target: number;
  /** The same sum sized on the weeks BEFORE the recent run — what the shelf
   *  wants once the current surge is over. */
  steady: number;
  quiet: number;
  dormant: boolean;
}

/** One target from one weekly series, so every kind is sized the same way. */
function targetFrom(weekly: number[], rate: number): number {
  const mu = rate * COVER_WEEKS;
  // Poisson floor: lumpy low-volume demand has more spread than a short
  // observed series shows, and sqrt(mu) is that spread when nothing else is
  // known. Without it a design selling 0,0,1,0,2 gets almost no buffer.
  const sigma = Math.max(Math.sqrt(mu), stdev(weekly) * Math.sqrt(COVER_WEEKS));
  if (rate <= 0) return 0;
  // Anything that sells at all wants more than one on the shelf: at one, the
  // next order empties it and the one after that is a trip to Andover.
  return Math.max(2, Math.ceil(mu + Z * sigma));
}

/** The whole method, in one place, so canvases, kits and supplies agree. */
export function sizeTarget(weekly: number[]): Sized {
  const recent = weekly.slice(-RECENT_WEEKS);
  const before = weekly.slice(0, Math.max(0, weekly.length - RECENT_WEEKS));
  const recentRate = mean(recent);
  const baseRate = mean(weekly);
  const peak = weekly.length ? Math.max(...weekly) : 0;
  const quiet = quietWeeks(weekly);
  const dormant = quiet >= DORMANT_AFTER;

  // max(recent, baseline), never the average of the two: if the last month is
  // running hotter than the quarter, the last month is what the shelf has to
  // survive.
  const rate = Math.max(recentRate, baseRate);

  // A dormant item is NOT sized on its history. Honey Deuce sold 23 in a week
  // during the US Open and nothing since; carrying a US Open buffer through
  // the winter is stock sitting still, and the spike is also what inflates
  // its sigma. Seasonal demand is a reason to plan a pull before the season,
  // not to hold the peak all year.
  const target = dormant ? 0 : targetFrom(weekly, rate);
  const steady = targetFrom(before, mean(before));

  return { recentRate, baseRate, rate, peak, target, steady, quiet, dormant };
}

interface Row extends Sized {
  kind: "canvas" | "kit" | "supply";
  key: string;
  name: string;
  detail?: string;
  weekly: number[];
  home: number;
  market: number;
  andover: number;
  currentTarget: number;
  currentIsOverride: boolean;
  /** Units already bought and not yet in the building — a purchase order
   *  still `ordered`. Without this, a shortfall that is already on a boat
   *  reads as something to go and buy a second time. */
  inbound: number;
}

async function main() {
  // ---- the weeks we are measuring over --------------------------------
  // The current week is incomplete, so it is read but never averaged: four
  // days of a week look like a collapse in demand.
  const thisMonday = mondayOf(new Date());
  const weekKeys: string[] = [];
  for (let i = WEEKS; i >= 1; i--) {
    const d = new Date(Date.parse(`${thisMonday}T00:00:00Z`) - i * WEEK_MS);
    weekKeys.push(d.toISOString().slice(0, 10));
  }
  const weekIndex = new Map(weekKeys.map((w, i) => [w, i]));
  const since = new Date(Date.parse(`${weekKeys[0]}T00:00:00Z`));

  const orders = await prisma.shopifyOrder.findMany({
    where: {
      fulfilledAt: { not: null },
      OR: [{ orderDate: { gte: since } }, { orderDate: null, createdAt: { gte: since } }],
    },
    select: {
      sourceName: true,
      orderDate: true,
      createdAt: true,
      items: {
        where: { processed: true },
        select: { designId: true, supplyId: true, quantity: true, needsKit: true },
      },
    },
  });

  // ---- the catalogue ---------------------------------------------------
  const designs = await prisma.design.findMany({
    where: { deletedAt: null, archivedAt: null, printVersionOf: null, meshCount: { in: [13, 18] } },
    select: {
      id: true, name: true, meshCount: true, kitGroupId: true,
      canvasPrinted: true, marketCanvasPrinted: true, canvasAndover: true,
      kitsReady: true, marketKitsReady: true, kitsAndover: true,
      restockTarget: true, kitRestockTarget: true,
    },
  });
  const designById = new Map(designs.map((d) => [d.id, d]));

  const groups = await prisma.kitGroup.findMany({
    select: {
      id: true, name: true, kitsReady: true, marketKitsReady: true, kitsAndover: true,
      kitRestockTarget: true, designs: { select: { id: true, name: true } },
    },
  });

  const supplies = await prisma.supply.findMany({
    select: {
      id: true, name: true, dmcNumber: true,
      quantity: true, marketQuantity: true, andoverQuantity: true, restockTarget: true,
    },
  });
  const supplyById = new Map(supplies.map((s) => [s.id, s]));

  // ---- weekly demand on HOME ------------------------------------------
  const blank = () => new Array(WEEKS).fill(0) as number[];
  const canvasWeeks = new Map<string, number[]>();
  const kitWeeks = new Map<string, number[]>(); // keyed by pool: kitGroupId ?? designId
  const supplyWeeks = new Map<string, number[]>();
  let posUnits = 0;
  let homeUnits = 0;

  for (const o of orders) {
    const w = weekIndex.get(mondayOf(o.orderDate ?? o.createdAt));
    if (w === undefined) continue; // the incomplete current week
    const units = o.items.reduce((s, i) => s + i.quantity, 0);
    if (isPosSource(o.sourceName)) {
      // Draws the market tote, then Andover. Never home — so it is counted
      // only to report how much of the business this view excludes.
      posUnits += units;
      continue;
    }
    homeUnits += units;

    for (const it of o.items) {
      if (it.designId) {
        const d = designById.get(it.designId);
        if (!d) continue;
        const c = canvasWeeks.get(it.designId) ?? blank();
        c[w] += it.quantity;
        canvasWeeks.set(it.designId, c);

        if (it.needsKit) {
          // Pooled bags are interchangeable, so demand belongs to the pool.
          const key = d.kitGroupId ?? d.id;
          const k = kitWeeks.get(key) ?? blank();
          k[w] += it.quantity;
          kitWeeks.set(key, k);
        }
      } else if (it.supplyId && supplyById.has(it.supplyId)) {
        const s = supplyWeeks.get(it.supplyId) ?? blank();
        s[w] += it.quantity;
        supplyWeeks.set(it.supplyId, s);
      }
    }
  }

  // ---- what is already bought and not yet here --------------------------
  // A purchase order stays `ordered` until somebody receives it
  // (scripts/receive-invoice.ts). Those units are paid for, so they are not a
  // reason to order again — but they are also NOT on the shelf, so they are
  // not a reason to skip a trip to Andover either. They get their own column.
  const inbound = new Map<string, number>();
  const inKey = (kind: string, id: string) => `${kind}:${id}`;
  for (const l of await prisma.purchaseOrderLine.findMany({
    where: { purchaseOrder: { status: "ordered" } },
    select: { quantity: true, kind: true, designId: true, kitGroupId: true, supplyId: true },
  })) {
    const id = l.kitGroupId ?? l.designId ?? l.supplyId;
    if (!id) continue; // an unresolved import line targets nothing
    const k = inKey(l.kind, id);
    inbound.set(k, (inbound.get(k) ?? 0) + l.quantity);
  }

  // ---- rows -------------------------------------------------------------
  const rows: Row[] = [];

  for (const d of designs) {
    const weekly = canvasWeeks.get(d.id) ?? blank();
    rows.push({
      kind: "canvas",
      key: d.id,
      name: d.name,
      detail: `${d.meshCount}ct`,
      weekly,
      home: d.canvasPrinted,
      market: d.marketCanvasPrinted,
      andover: d.canvasAndover,
      currentTarget: d.restockTarget ?? TARGET_FOR.canvas,
      currentIsOverride: d.restockTarget != null,
      inbound: inbound.get(inKey("canvas", d.id)) ?? 0,
      ...sizeTarget(weekly),
    });
  }

  // Kits: one row per pool, one per unpooled design.
  const pooledMembers = new Set(designs.filter((d) => d.kitGroupId).map((d) => d.id));
  for (const d of designs) {
    if (pooledMembers.has(d.id)) continue;
    const weekly = kitWeeks.get(d.id) ?? blank();
    rows.push({
      kind: "kit",
      key: d.id,
      name: d.name,
      detail: `${d.meshCount}ct`,
      weekly,
      home: d.kitsReady,
      market: d.marketKitsReady,
      andover: d.kitsAndover,
      currentTarget: d.kitRestockTarget ?? TARGET_FOR.kit,
      currentIsOverride: d.kitRestockTarget != null,
      inbound: inbound.get(inKey("kit", d.id)) ?? 0,
      ...sizeTarget(weekly),
    });
  }
  for (const g of groups) {
    const weekly = kitWeeks.get(g.id) ?? blank();
    rows.push({
      kind: "kit",
      key: g.id,
      name: g.name,
      detail: `pool: ${g.designs.map((m) => m.name).join(", ")}`,
      weekly,
      home: g.kitsReady,
      market: g.marketKitsReady,
      andover: g.kitsAndover,
      currentTarget: g.kitRestockTarget ?? TARGET_FOR.kit,
      currentIsOverride: g.kitRestockTarget != null,
      inbound: inbound.get(inKey("kit", g.id)) ?? 0,
      ...sizeTarget(weekly),
    });
  }

  for (const s of supplies) {
    const weekly = supplyWeeks.get(s.id) ?? blank();
    rows.push({
      kind: "supply",
      key: s.id,
      name: s.name,
      detail: s.dmcNumber ? "loose thread" : undefined,
      weekly,
      home: s.quantity,
      market: s.marketQuantity,
      andover: s.andoverQuantity,
      currentTarget: s.restockTarget ?? defaultSupplyTarget(s.name),
      currentIsOverride: s.restockTarget != null,
      inbound: inbound.get(inKey("supply", s.id)) ?? 0,
      ...sizeTarget(weekly),
    });
  }

  // ---- report -----------------------------------------------------------
  console.log(
    `\nWeeks measured: ${weekKeys[0]} .. ${weekKeys[weekKeys.length - 1]} (${WEEKS} complete weeks; ` +
      `the current part-week is excluded)`,
  );
  console.log(
    `Cover ${COVER_WEEKS} weeks (${num("cover", 3) - 1}-week Andover cycle + 1 week slack), buffer ${Z} sigma, ` +
      `rate = max(last ${RECENT_WEEKS} weeks, all ${WEEKS})`,
  );
  console.log(`Non-POS units measured: ${homeUnits}.  POS units excluded (they draw the tote): ${posUnits}`);

  // Retired rows are kept only so historical order lines still point
  // somewhere (see CLAUDE.md on the Project Bag rename). They hold no stock
  // and must never be suggested.
  const isRetired = (r: Row) => /\(retired\)/i.test(r.name);

  /** What is missing after home, Andover and anything already on order. */
  const shortfall = (r: Row, gap: number) => Math.max(0, gap - r.andover - r.inbound);
  const shortNote = (r: Row, gap: number) => {
    const miss = shortfall(r, gap);
    if (miss > 0) return `  ORDER ${miss} — none at Andover, none on order`;
    if (gap > r.andover) return `  ${gap - r.andover} short at Andover, but ${r.inbound} already on order`;
    return "";
  };

  // ---- the only thing that is actually urgent ---------------------------
  const cover = (r: Row) => (r.rate > 0 ? r.home / r.rate : Infinity);
  const urgent = rows
    .filter((r) => !r.dormant && !isRetired(r) && r.rate > 0 && cover(r) < COVER_WEEKS)
    .sort((a, b) => cover(a) - cover(b));

  console.log(`\n\n${"=".repeat(118)}`);
  console.log(
    `RUNS OUT BEFORE THE NEXT ANDOVER TRIP — ${urgent.length} items with under ${COVER_WEEKS} weeks at home`,
  );
  console.log("=".repeat(118));
  console.log(
    `  ${"item".padEnd(40)} ${"kind".padEnd(7)} ${"/wk".padStart(5)} ${"HOME".padStart(5)} ` +
      `${"weeks".padStart(6)} ${"andov".padStart(6)} ${"want".padStart(5)} ${"pull".padStart(5)}`,
  );
  for (const r of urgent.slice(0, 45)) {
    const gap = Math.max(0, r.target - r.home);
    const pull = Math.min(r.andover, gap);
    console.log(
      `  ${r.name.slice(0, 40).padEnd(40)} ${r.kind.padEnd(7)} ${r.rate.toFixed(1).padStart(5)} ` +
        `${String(r.home).padStart(5)} ${cover(r).toFixed(1).padStart(6)} ${String(r.andover).padStart(6)} ` +
        `${String(r.target).padStart(5)} ${String(pull).padStart(5)}` +
        shortNote(r, gap),
    );
  }
  if (urgent.length > 45) console.log(`  ... and ${urgent.length - 45} more`);

  for (const kind of ["canvas", "kit", "supply"] as const) {
    const group = rows
      .filter((r) => r.kind === kind && !isRetired(r))
      .sort((a, b) => b.rate - a.rate || b.target - a.target);
    const live = group.filter((r) => r.target > 0);
    const dormant = group.filter((r) => r.dormant && r.peak > 0);

    console.log(
      `\n\n${"=".repeat(118)}\n${kind.toUpperCase()} — ${live.length} selling now, ` +
        `${dormant.length} dormant, ${group.length - live.length - dormant.length} never sold in ${WEEKS} weeks\n${"=".repeat(118)}`,
    );
    console.log(
      `  ${"item".padEnd(40)} ${"/wk now".padStart(8)} ${"/wk avg".padStart(8)} ${"peak".padStart(5)} ` +
        `${"HOME".padStart(6)} ${"tote".padStart(5)} ${"andov".padStart(6)} ${"now".padStart(5)} ` +
        `${"KEEP".padStart(6)} ${"Jan".padStart(5)} ${"pull".padStart(6)}`,
    );
    for (const r of live) {
      const gap = Math.max(0, r.target - r.home);
      const pull = Math.min(r.andover, gap);
      console.log(
        `  ${r.name.slice(0, 40).padEnd(40)} ${r.recentRate.toFixed(1).padStart(8)} ${r.baseRate.toFixed(1).padStart(8)} ` +
          `${String(r.peak).padStart(5)} ${String(r.home).padStart(6)} ${String(r.market).padStart(5)} ` +
          `${String(r.andover).padStart(6)} ${String(r.currentTarget).padStart(5)}${r.currentIsOverride ? "*" : " "} ` +
          `${String(r.target).padStart(5)} ${String(r.steady).padStart(5)} ${String(pull).padStart(6)}` +
          shortNote(r, gap),
      );
    }

    const totalTarget = live.reduce((s, r) => s + r.target, 0);
    const totalSteady = live.reduce((s, r) => s + r.steady, 0);
    const totalHome = live.reduce((s, r) => s + r.home, 0);
    const totalPull = live.reduce((s, r) => s + Math.min(r.andover, Math.max(0, r.target - r.home)), 0);
    console.log(
      `\n  totals across the ${live.length} selling now: at home ${totalHome}, keep ${totalTarget} ` +
        `(${totalSteady} once the surge passes), pull ${totalPull} from Andover`,
    );

    if (dormant.length)
      console.log(
        `\n  dormant — nothing sold in ${DORMANT_AFTER}+ weeks, holding ${dormant.reduce((s, r) => s + r.home, 0)} at home:\n    ` +
          dormant
            .slice(0, 14)
            .map((r) => `${r.name} (${r.home} home, peaked ${r.peak}/wk)`)
            .join(", ") +
          (dormant.length > 14 ? `, +${dormant.length - 14} more` : ""),
      );

    const never = group.filter((r) => !r.dormant && r.target === 0 && r.home > 0);
    if (never.length)
      console.log(
        `\n  never sold in ${WEEKS} weeks but sitting at home (${never.reduce((s, r) => s + r.home, 0)} units): ` +
          never.slice(0, 12).map((r) => `${r.name} ${r.home}`).join(", ") +
          (never.length > 12 ? `, +${never.length - 12} more` : ""),
      );
  }

  // ---- a canvas with no bag, and a bag with no canvas -------------------
  // Selling a kit takes one of each, so the smaller of the two is what can
  // actually be sold. The two are separate purchases from separate suppliers
  // and arrive on different days, so they drift apart without anything
  // noticing.
  const canvasByDesign = new Map(rows.filter((r) => r.kind === "canvas").map((r) => [r.key, r]));
  const mismatched: string[] = [];
  for (const r of rows.filter((x) => x.kind === "kit" && !x.dormant && x.rate > 0)) {
    const c = canvasByDesign.get(r.key);
    if (!c) continue; // a pool, whose members each have their own canvases
    if (c.home >= r.target && r.home >= r.target) continue;
    const limit = Math.min(c.home, r.home);
    if (limit >= Math.ceil(r.rate * COVER_WEEKS)) continue;
    mismatched.push(
      `  ${r.name.slice(0, 34).padEnd(34)} ${r.rate.toFixed(1).padStart(5)}/wk kits  ` +
        `canvas ${String(c.home).padStart(4)}  bags ${String(r.home).padStart(4)}  ` +
        `-> only ${limit} sellable as a kit`,
    );
  }
  if (mismatched.length) {
    console.log(`\n\n${"=".repeat(118)}`);
    console.log(`CANVAS AND BAG OUT OF STEP — a kit sale needs one of each, so the smaller number is the real stock`);
    console.log("=".repeat(118));
    for (const m of mismatched.slice(0, 30)) console.log(m);
  }

  const csv = opt("csv");
  if (csv) {
    const lines = [
      "kind,name,detail,per_week_recent,per_week_avg,peak_week,home,tote,andover,current_target,suggested_target,january_target,weeks_of_cover_now,pull_now,on_order,to_order",
    ];
    // Retired rows hold no stock and can never be a target — they exist so
    // historical order lines still point somewhere. Leaving them in the CSV
    // puts a dead row on the order list (Project Bag (retired), 20 units).
    for (const r of rows.filter((x) => !isRetired(x) && (x.target > 0 || x.home > 0))) {
      const pull = Math.min(r.andover, Math.max(0, r.target - r.home));
      lines.push(
        [
          r.kind, `"${r.name.replace(/"/g, '""')}"`, `"${(r.detail ?? "").replace(/"/g, '""')}"`,
          r.recentRate.toFixed(2), r.baseRate.toFixed(2), r.peak, r.home, r.market, r.andover,
          r.currentTarget, r.target, r.steady,
          r.rate > 0 ? (r.home / r.rate).toFixed(1) : "",
          pull, r.inbound, Math.max(0, r.target - r.home - r.andover - r.inbound),
        ].join(","),
      );
    }
    await (await import("node:fs/promises")).writeFile(csv, lines.join("\n") + "\n");
    console.log(`\nwrote ${lines.length - 1} rows to ${csv}`);
  }

  // ---- store them -------------------------------------------------------
  // `restockTarget` means HOME + MARKET TOTE — see src/lib/stock-targets.ts,
  // and the alerts and pickup pages compare against `home + tote`. Everything
  // above is sized for home alone, because the tote is reserved for markets
  // and a POS sale never touches home. So the stored number is the home
  // target PLUS what is in the tote today; writing the bare home figure would
  // set every target short by the tote and under-fetch at Andover forever.
  //
  // A row wanting nothing at home stores a flat 0, NOT 0 + tote. Tracking the
  // tote there would make a dead design read "low" the moment its last market
  // unit sold, which is an alert to go and fetch something nobody has bought
  // in four months.
  const stored = (r: Row) => (UNDO ? null : r.target > 0 ? r.target + r.market : 0);

  const writable = rows.filter((r) => !isRetired(r));
  const changes = writable
    .map((r) => ({ r, from: r.currentIsOverride ? r.currentTarget : null, to: stored(r) }))
    .filter((c) => c.from !== c.to);

  console.log(`\n\n${"=".repeat(118)}`);
  console.log(
    UNDO
      ? `CLEAR STORED TARGETS — ${changes.length} rows back to the house default`
      : `STORE AS RESTOCK TARGETS — ${changes.length} of ${writable.length} rows change` +
        ` (stored value = home target + tote, the column's own meaning)`,
  );
  console.log("=".repeat(118));

  const zeroed = changes.filter((c) => c.to === 0);
  if (!UNDO)
    console.log(
      `  ${changes.length - zeroed.length} rows get a real target; ${zeroed.length} get 0 — nothing sold\n` +
        `  in ${WEEKS} weeks, so the honest answer is "do not fetch any". A 0 target raises no low\n` +
        `  alert and pre-fills no grab box; re-run this script when one of them starts selling.`,
    );

  if (!WRITE) {
    console.log(`\n  DRY RUN — nothing written. Re-run with --write to apply.`);
    for (const c of changes.slice(0, 20))
      console.log(
        `    ${c.r.kind.padEnd(7)} ${c.r.name.slice(0, 44).padEnd(44)} ` +
          `${String(c.from ?? `default ${c.r.currentTarget}`).padStart(11)} -> ${String(c.to)}`,
      );
    if (changes.length > 20) console.log(`    ... and ${changes.length - 20} more`);
  } else {
    // One transaction: a half-applied set of targets is a shelf plan that
    // disagrees with itself, and nothing downstream could tell.
    const groupIds = new Set(groups.map((g) => g.id));
    const supplyIds = new Set(supplies.map((x) => x.id));
    await prisma.$transaction(
      changes.map((c) =>
        c.r.kind === "canvas"
          ? prisma.design.update({ where: { id: c.r.key }, data: { restockTarget: c.to } })
          : c.r.kind === "supply" && supplyIds.has(c.r.key)
            ? prisma.supply.update({ where: { id: c.r.key }, data: { restockTarget: c.to } })
            : groupIds.has(c.r.key)
              ? prisma.kitGroup.update({ where: { id: c.r.key }, data: { kitRestockTarget: c.to } })
              : prisma.design.update({ where: { id: c.r.key }, data: { kitRestockTarget: c.to } }),
      ),
    );
    console.log(`\n  WROTE ${changes.length} targets.`);
  }

  // ---- what this deliberately does not size for -------------------------
  const events = await prisma.ticketTailorEvent.findMany({
    where: { startsAt: { gte: new Date(Date.now() - 30 * 86400000) } },
    orderBy: { startsAt: "asc" },
    select: { name: true, startsAt: true, state: true, canvasConfirmedAt: true, kitsConfirmedAt: true },
  });
  if (events.length) {
    console.log(`\n\nSIP-AND-STITCH — draws HOME, and is NOT in any target above:`);
    for (const e of events)
      console.log(
        `  ${e.startsAt.toISOString().slice(0, 10)}  ${(e.name ?? "").slice(0, 46).padEnd(46)} ${e.state}` +
          `  canvas ${e.canvasConfirmedAt ? "deducted" : "NOT deducted"}, kits ${e.kitsConfirmedAt ? "deducted" : "NOT deducted"}`,
      );
    console.log(
      `  Pull event stock per event, on top of these targets. The 14 Dec event took 52 canvases and\n` +
        `  53 kits out of home in one night — more than any design sells online in a quarter.`,
    );
  }
}

main().finally(() => prisma.$disconnect());
