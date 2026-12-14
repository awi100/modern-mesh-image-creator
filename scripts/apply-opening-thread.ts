/**
 * Give the loose kit thread an opening cost.
 *
 * These skeins have no invoice — they predate the costing tables — so the only
 * way to value them is a rate someone chooses. That rate is $1.25, PricingSettings'
 * skeinCost, confirmed by the owner on 13 Dec 2026.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/apply-opening-thread.ts            # dry run
 *   npx tsx --tsconfig tsconfig.json scripts/apply-opening-thread.ts --write
 *   npx tsx --tsconfig tsconfig.json scripts/apply-opening-thread.ts --undo --batch=<id>
 *   npx tsx --tsconfig tsconfig.json scripts/apply-opening-thread.ts --redate [--batch=<id>]
 *
 * This is the same job as POST /api/inventory/valuation/opening with
 * applyDefaultsTo: "thread", done from the command line because the page is
 * behind the app password. It keeps the route's two safety properties:
 *
 *   - The QUANTITY is re-derived from the valuation at the moment of the call,
 *     never passed in. Running it twice writes nothing the second time,
 *     because the first run covered those units. An inflated inventory figure
 *     is the expensive direction on a tax return.
 *   - Every layer is source "opening", estimated, and carries a batch id, so
 *     it can be told from an invoiced cost and undone on its own.
 */

import { prisma } from "../src/lib/prisma";
import { buildValuation } from "../src/lib/valuation";
import { OPENING_STOCK_DAY } from "../src/lib/costing";
import { businessToday, endOfBusinessDay, startOfBusinessDay } from "../src/lib/business-day";

const WRITE = process.argv.includes("--write");
const UNDO = process.argv.includes("--undo");
const REDATE = process.argv.includes("--redate");
const BATCH_ARG = process.argv.find((a) => a.startsWith("--batch="))?.slice(8);
const RECEIVED_ARG = process.argv.find((a) => a.startsWith("--received="))?.slice(11);

/** Only ever source "opening" and estimated: a purchase layer is evidence of a
 *  supplier invoice and is never rewritten or deleted from here. */
const OPENING_ONLY = { source: "opening", estimated: true, lineId: null } as const;

/** The rate, stated here rather than taken from settings, so the number that
 *  went onto the tax return is in the file that wrote it. It is checked
 *  against PricingSettings below and the run stops if they disagree. */
const SKEIN_COST = 1.25;

/**
 * Correct the date on opening layers already written, in place.
 *
 * Same reasoning as the importers' `--reconcile`: what is being corrected is a
 * COLUMN, so it is updated where it sits. Deleting 68 layers to recreate them
 * would churn every layer id and can fail halfway, leaving the valuation
 * holding less than it started with. Only `receivedAt` is touched —
 * `quantity`, `remaining` and `landedUnitCost` are left alone, because a
 * correction to WHEN stock arrived must not quietly become a correction to how
 * much of it there is or what it cost.
 */
async function redate() {
  const target = startOfBusinessDay(RECEIVED_ARG || OPENING_STOCK_DAY);
  if (!target) {
    console.log("--received must be YYYY-MM-DD");
    return;
  }
  if (BATCH_ARG && !/^batch-\d{4}-\d{2}-\d{2}-[a-z0-9]{1,12}$/.test(BATCH_ARG)) {
    console.log("--batch must be a batch id a write run printed");
    return;
  }

  const where = {
    ...OPENING_ONLY,
    kind: "thread",
    ...(BATCH_ARG ? { notes: { startsWith: BATCH_ARG } } : {}),
  };
  const layers = await prisma.costLayer.findMany({
    where,
    select: { id: true, threadKey: true, quantity: true, landedUnitCost: true, receivedAt: true, notes: true },
    orderBy: { threadKey: "asc" },
  });

  if (!layers.length) {
    console.log("no opening thread layers match — nothing to re-date");
    return;
  }

  const wrong = layers.filter((l) => l.receivedAt.getTime() !== target.getTime());
  console.log(
    `${layers.length} opening thread layer(s)${BATCH_ARG ? ` in ${BATCH_ARG}` : ""}, ` +
    `${wrong.length} to re-date to ${target.toISOString()} (${OPENING_STOCK_DAY} 00:00 Boston)\n`,
  );
  if (!wrong.length) {
    console.log("every one is already dated correctly");
    return;
  }

  for (const l of wrong.slice(0, 12)) {
    console.log(
      `  ${String(l.threadKey).padEnd(16)} ${String(l.quantity).padStart(4)} @ $${l.landedUnitCost.toFixed(2)}  ` +
      `${l.receivedAt.toISOString()}  ->  ${target.toISOString()}`,
    );
  }
  if (wrong.length > 12) console.log(`  ... and ${wrong.length - 12} more`);

  const value = wrong.reduce((sum, l) => sum + l.quantity * l.landedUnitCost, 0);
  console.log(`\n$${value.toFixed(2)} of cost moves date; quantity, remaining and unit cost are untouched`);

  if (!WRITE) {
    console.log("\nDRY RUN — nothing changed. Re-run with --redate --write.");
    return;
  }
  const done = await prisma.costLayer.updateMany({
    where: { id: { in: wrong.map((l) => l.id) } },
    data: { receivedAt: target },
  });
  console.log(`\nre-dated ${done.count} layer(s)`);
}

async function main() {
  if (REDATE) {
    await redate();
    return;
  }
  if (UNDO) {
    if (!BATCH_ARG || !/^batch-\d{4}-\d{2}-\d{2}-[a-z0-9]{1,12}$/.test(BATCH_ARG)) {
      console.log("--undo needs --batch=<the id the write run printed>");
      return;
    }
    // Narrow on purpose: an estimated opening layer with this batch id, and
    // nothing else. A purchase layer is evidence of a supplier invoice.
    const where = { ...OPENING_ONLY, notes: { startsWith: BATCH_ARG } };
    const n = await prisma.costLayer.count({ where });
    console.log(`${n} opening layer(s) carry batch ${BATCH_ARG}`);
    if (!WRITE) {
      console.log("DRY RUN — nothing deleted. Re-run with --undo --write --batch=...");
      return;
    }
    const gone = await prisma.costLayer.deleteMany({ where });
    console.log(`deleted ${gone.count}`);
    return;
  }

  const settings = await prisma.pricingSettings.findFirst();
  const configured = settings?.skeinCost ?? null;
  console.log(`PricingSettings.skeinCost = ${configured ?? "(none)"}  ·  applying $${SKEIN_COST}`);
  if (configured != null && Math.abs(configured - SKEIN_COST) > 0.001) {
    console.log(
      `\nSTOPPED: settings say $${configured} but this script applies $${SKEIN_COST}. ` +
      `Someone changed one of them. Decide which is right before writing.`,
    );
    return;
  }

  const receivedAt = startOfBusinessDay(RECEIVED_ARG || OPENING_STOCK_DAY);
  if (!receivedAt) {
    console.log("--received must be YYYY-MM-DD");
    return;
  }
  // End of today in Boston, not on whatever clock the host keeps.
  const asOf = endOfBusinessDay(businessToday())!;
  const report = await buildValuation(prisma, asOf);

  const rows = report.rows.filter((r) => r.kind === "thread" && r.uncovered > 0);
  const units = rows.reduce((s, r) => s + r.uncovered, 0);

  console.log(`\n${rows.length} thread rows with uncovered units, ${units} skeins`);
  console.log(`value at $${SKEIN_COST}/skein: $${(units * SKEIN_COST).toFixed(2)}\n`);
  for (const r of rows.slice(0, 12))
    console.log(`  ${r.label.padEnd(34)} ${String(r.uncovered).padStart(4)} skeins  (default rate ${r.defaultUnitCost ?? "none"})`);
  if (rows.length > 12) console.log(`  ... and ${rows.length - 12} more`);

  const already = report.rows.filter((r) => r.kind === "thread" && r.uncovered === 0).length;
  if (already) console.log(`\n(${already} thread rows are already covered and are left alone)`);

  if (!rows.length) {
    console.log("\nnothing to do");
    return;
  }
  if (!WRITE) {
    console.log(`\nDRY RUN — nothing written. Re-run with --write.`);
    return;
  }

  console.log(`\nlayers will be dated ${receivedAt.toISOString()} (${RECEIVED_ARG || OPENING_STOCK_DAY} 00:00 Boston)`);
  const batch = `batch-${businessToday()}-${Math.random().toString(36).slice(2, 8)}`;
  // One request, not one per row: sequential writes to this database are the
  // slow part (see CLAUDE.md on the Ticket Tailor sync).
  const written = await prisma.costLayer.createMany({
    data: rows.map((r) => ({
      kind: "thread" as const,
      designId: null,
      kitGroupId: null,
      supplyId: null,
      threadKey: r.threadKey,
      quantity: r.uncovered,
      remaining: r.uncovered,
      landedUnitCost: SKEIN_COST,
      receivedAt,
      source: "opening",
      estimated: true,
      notes: `${batch} · opening cost for stock with no invoice · loose kit thread at $${SKEIN_COST}/skein`,
    })),
  });

  console.log(`\nwrote ${written.count} opening layers, ${units} skeins, $${(units * SKEIN_COST).toFixed(2)}`);
  console.log(`batch id: ${batch}`);
  console.log(`undo with: --undo --write --batch=${batch}`);
}

main().finally(() => prisma.$disconnect());
