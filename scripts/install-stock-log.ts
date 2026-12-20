/**
 * Install the stock change log trigger (src/lib/stock-log-sql.ts).
 *
 *   npx tsx --env-file=.env.local scripts/install-stock-log.ts          # dry run
 *   npx tsx --env-file=.env.local scripts/install-stock-log.ts --write  # install
 *   npx tsx --env-file=.env.local scripts/install-stock-log.ts --check  # is it there?
 *
 * The dry run installs the trigger INSIDE a transaction, exercises it against
 * real rows, checks what it wrote, and rolls the lot back, trigger included,
 * because Postgres DDL is transactional. So the first real stock write is not
 * the first time the trigger runs.
 *
 * The stock_changes TABLE must exist first: it is in schema.prisma, so
 * `npx prisma db push` (no flags) creates it.
 *
 * Re-running --write is safe: every statement is CREATE OR REPLACE.
 */

import { prisma } from "../src/lib/prisma";
import { stockLogStatements, STOCK_LOG_TABLES, STOCK_LOG_TRIGGER_NAMES } from "../src/lib/stock-log-sql";
import { labelStockChange } from "../src/lib/stock-log";
import type { Prisma } from "@prisma/client";

const args = new Set(process.argv.slice(2));
const WRITE = args.has("--write");
const CHECK = args.has("--check");

class Rollback extends Error {}

async function installed(db: Prisma.TransactionClient | typeof prisma) {
  const rows = await db.$queryRaw<{ table: string; trigger: string }[]>`
    SELECT event_object_table AS "table", trigger_name AS "trigger"
    FROM information_schema.triggers
    WHERE trigger_schema = 'public' AND trigger_name LIKE 'mm_stock_log_%'
    GROUP BY 1, 2 ORDER BY 1, 2`;
  return rows;
}

function expectAllTriggers(rows: { table: string; trigger: string }[]): string[] {
  const missing: string[] = [];
  for (const [table] of STOCK_LOG_TABLES) {
    for (const t of STOCK_LOG_TRIGGER_NAMES) {
      if (!rows.some((r) => r.table === table && r.trigger === t)) missing.push(`${table}.${t}`);
    }
  }
  return missing;
}

let failures = 0;
function check(ok: boolean, what: string) {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type Row = { entity: string; entity_id: string; op: string; before: Record<string, number> | null; after: Record<string, number> | null; source: string | null; note: string | null };

async function exercise(tx: Prisma.TransactionClient) {
  const since = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`;
  const t0 = since[0].now;
  const rowsSince = () => tx.$queryRaw<Row[]>`
    SELECT entity, entity_id, op, before, after, source, note FROM stock_changes
    WHERE created_at >= ${t0} ORDER BY created_at`;

  const design = await tx.design.findFirstOrThrow({
    where: { deletedAt: null, kitGroupId: null, canvasPrinted: { gt: 0 } },
    select: { id: true, name: true, canvasPrinted: true, canvasAndover: true },
  });
  const group = await tx.kitGroup.findFirst({ select: { id: true, name: true, kitsReady: true } });
  const supply = await tx.supply.findFirstOrThrow({ select: { id: true, name: true, quantity: true } });

  console.log(`\nExercising on ${design.name}, ${group?.name ?? "(no kit pool)"}, ${supply.name}:`);

  // 1. A labelled change to a design.
  await labelStockChange(tx, "script", "install-stock-log dry run");
  await tx.design.update({ where: { id: design.id }, data: { canvasPrinted: { increment: 1 } } });
  let rows = await rowsSince();
  check(rows.length === 1, `a design stock change writes one row (got ${rows.length})`);
  const r = rows[0];
  check(r?.entity === "design" && r.entity_id === design.id && r.op === "update", "row names the design and the op");
  check(r?.before?.canvasHome === design.canvasPrinted && r?.after?.canvasHome === design.canvasPrinted + 1,
    `before/after carry the change (${r?.before?.canvasHome} -> ${r?.after?.canvasHome})`);
  check(r?.before?.canvasAndover === design.canvasAndover && r?.after?.canvasAndover === design.canvasAndover,
    "an untouched counter is in both snapshots, unchanged");
  check(Object.keys(r?.after ?? {}).length === 6, "a design snapshot carries all six counters");
  check(r?.source === "script" && r?.note === "install-stock-log dry run", "the label reached the row");

  // 2. A write that does not touch stock writes nothing.
  await tx.design.update({ where: { id: design.id }, data: { name: design.name } });
  rows = await rowsSince();
  check(rows.length === 1, "a non-stock update writes no row");

  // 3. Naming a stock column without changing it writes nothing.
  await tx.design.update({ where: { id: design.id }, data: { canvasPrinted: design.canvasPrinted + 1 } });
  rows = await rowsSince();
  check(rows.length === 1, "setting a counter to its own value writes no row");

  // 4. A kit pool.
  if (group) {
    await tx.kitGroup.update({ where: { id: group.id }, data: { kitsReady: { increment: 2 } } });
    rows = await rowsSince();
    const g = rows.find((x) => x.entity === "kit_group");
    check(!!g && g.after!.kitsHome - g.before!.kitsHome === 2 && Object.keys(g.after!).length === 3, "a kit pool change is logged with its three counters");
  }

  // 5. A supply, and a later label replacing an earlier one in the same transaction.
  await labelStockChange(tx, "manual", "second label");
  await tx.supply.update({ where: { id: supply.id }, data: { quantity: { increment: 3 } } });
  rows = await rowsSince();
  const s = rows.find((x) => x.entity === "supply");
  check(!!s && s.after!.home - s.before!.home === 3, "a supply change is logged");
  check(s?.source === "manual" && s?.note === "second label", "relabelling mid-transaction applies to later writes");

  // 6. An empty label reads as "no reason given", not as an empty string.
  await labelStockChange(tx, "script", "");
  await tx.supply.update({ where: { id: supply.id }, data: { quantity: { increment: 1 } } });
  rows = await rowsSince();
  check(rows[rows.length - 1]?.note === null, "an empty note is stored as null");

  // 7. updateMany fires per row.
  const n = await tx.design.updateMany({ where: { id: design.id }, data: { canvasPrinted: { increment: 1 } } });
  rows = await rowsSince();
  check(n.count === 1 && rows.filter((x) => x.entity === "design").length === 2, "updateMany is logged too");
}

async function main() {
  if (CHECK) {
    const rows = await installed(prisma);
    const missing = expectAllTriggers(rows);
    console.log(rows.length ? rows.map((r) => `  ${r.table}.${r.trigger}`).join("\n") : "  (no stock log triggers)");
    const count = await prisma.stockChange.count();
    console.log(missing.length ? `\nMISSING: ${missing.join(", ")}` : "\nAll triggers installed.", `stock_changes rows: ${count}`);
    return;
  }

  try {
    await prisma.$transaction(
      async (tx) => {
        for (const stmt of stockLogStatements()) await tx.$executeRawUnsafe(stmt);
        const missing = expectAllTriggers(await installed(tx));
        check(missing.length === 0, `all ${STOCK_LOG_TABLES.length * 2} triggers present${missing.length ? ` (missing ${missing.join(", ")})` : ""}`);

        if (!WRITE) {
          await exercise(tx);
          throw new Rollback();
        }
        if (failures) throw new Error("trigger check failed; nothing installed");
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }

  if (WRITE) {
    console.log("\nInstalled. Now on the live database:");
    const rows = await installed(prisma);
    console.log(rows.map((r) => `  ${r.table}.${r.trigger}`).join("\n"));
  } else {
    console.log(`\n${failures ? `${failures} check(s) FAILED` : "All checks passed"}. Dry run: everything rolled back, trigger included.`);
  }
  if (failures) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
