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

const WRITE = process.argv.includes("--write");
const UNDO = process.argv.includes("--undo");
const BATCH_ARG = process.argv.find((a) => a.startsWith("--batch="))?.slice(8);

/** The rate, stated here rather than taken from settings, so the number that
 *  went onto the tax return is in the file that wrote it. It is checked
 *  against PricingSettings below and the run stops if they disagree. */
const SKEIN_COST = 1.25;

async function main() {
  if (UNDO) {
    if (!BATCH_ARG || !/^batch-\d{4}-\d{2}-\d{2}-[a-z0-9]{1,12}$/.test(BATCH_ARG)) {
      console.log("--undo needs --batch=<the id the write run printed>");
      return;
    }
    // Narrow on purpose: an estimated opening layer with this batch id, and
    // nothing else. A purchase layer is evidence of a supplier invoice.
    const where = {
      source: "opening",
      estimated: true,
      lineId: null,
      notes: { startsWith: BATCH_ARG },
    } as const;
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

  const asOf = new Date();
  asOf.setHours(23, 59, 59, 999);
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

  const batch = `batch-${asOf.toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;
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
      receivedAt: asOf,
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
