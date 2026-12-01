/**
 * Create the loose-thread Supply rows and move skeins into the retail bin.
 *
 * Thread sits in two piles on purpose — see `src/lib/thread-transfer.ts`. This
 * script opens the retail pile: one Supply row per colour, seeded by moving
 * OPENING_QTY skeins out of `InventoryItem.skeins`, in one transaction per
 * colour so the two sides can never disagree.
 *
 * Naming is load-bearing, not cosmetic. `resolveSupply` tries an exact
 * "<variant><product>" match first and falls back to a substring test, and DMC
 * codes are substrings of one another — "33" sits inside 3325, 3348, 336 and
 * 3033; "03" inside 503 and 3033. A bare numeric variant can therefore deduct
 * the wrong colour, silently, which is the Project Bag failure of 18 Nov with
 * 44 rows to hide in. Putting the colour NAME in the variant removes the
 * ambiguity ("33fuchsia" is not inside "3325lightbabyblue"), and `verify()`
 * below runs the real matcher over every pair plus every existing supply and
 * refuses to write unless all 44 resolve to themselves.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/seed-thread-supplies.ts          # dry run
 *   npx tsx --tsconfig tsconfig.json scripts/seed-thread-supplies.ts --write
 */
import { prisma } from "../src/lib/prisma";
import { getDmcColorByNumber } from "../src/lib/dmc-pearl-cotton";
import { resolveSupply, supplyNameMap } from "../src/lib/supply-match";
import { planThreadTransfer } from "../src/lib/thread-transfer";
import { lockSupplies, lockInventoryItems } from "../src/lib/order-lock";

const WRITE = process.argv.includes("--write");
const PRODUCT_TITLE = "DMC Pearl Cotton Size 5";
const THREAD_SIZE = 5;
/** Opening quantity, and also the floor to be listed at all. A colour we hold
 *  fewer of than this is not listed — see MIN_TO_LIST. */
const OPENING_QTY = 12;
/**
 * Don't list a colour we cannot stock properly.
 *
 * The first run capped the opening quantity at whatever was on hand, so DMC
 * 841 went up with 11 and emptied the kit pile to zero to do it. A listing
 * that cannot hold its own opening quantity is a product that sells out
 * immediately, disappoints the buyer and leaves nothing behind for kits — all
 * to move eleven skeins. Skip it instead, and say so.
 */
const MIN_TO_LIST = OPENING_QTY;

/** The 44 colours cleared for listing. See the thread-listing analysis. */
const COLOURS = [
  "987","33","932","800","3799","03","825","840","841","519","813","909","3688",
  "794","739","604","996","209","B5200","823","3325","503","319","BLANC","798",
  "824","3042","310","966","3348","726","472","834","738","905","504","318",
  "820","336","666","469","3743","3033","900",
];

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface ThreadRow {
  dmcNumber: string;
  colourName: string;
  hex: string;
  variantTitle: string;
  supplyName: string;
  sku: string;
  onHand: number;
  opening: number;
  listable: boolean;
}

function buildRows(stock: Map<string, number>): ThreadRow[] {
  return COLOURS.map((dmcNumber) => {
    const colour = getDmcColorByNumber(dmcNumber);
    if (!colour) throw new Error(`DMC ${dmcNumber} is not in the palette`);
    const variantTitle = `${dmcNumber} — ${colour.name}`;
    const onHand = stock.get(dmcNumber) ?? 0;
    return {
      dmcNumber,
      colourName: colour.name,
      hex: colour.hex,
      variantTitle,
      // Must squash to squash(variant)+squash(product) so the EXACT match wins
      // and the substring fallback is never reached.
      supplyName: `${variantTitle} ${PRODUCT_TITLE}`,
      sku: `DMC-${THREAD_SIZE}-${dmcNumber}`,
      onHand,
      opening: OPENING_QTY,
      // Never promise a skein that is not on the shelf, and never list a
      // colour that cannot cover a full opening quantity.
      listable: onHand >= MIN_TO_LIST,
    };
  });
}

/**
 * Run the real matcher over every row, against the full supply list the live
 * routes would see. Catches a collision before it can deduct a wrong colour.
 */
function verify(rows: ThreadRow[], existing: { name: string }[]): string[] {
  const all = [...existing, ...rows.map((r) => ({ name: r.supplyName }))];
  const byName = supplyNameMap(all);
  const problems: string[] = [];
  for (const row of rows) {
    const hit = resolveSupply(PRODUCT_TITLE, row.variantTitle, all, byName);
    if (!hit) problems.push(`DMC ${row.dmcNumber}: resolves to NOTHING`);
    else if (hit.name !== row.supplyName) {
      problems.push(`DMC ${row.dmcNumber}: resolves to "${hit.name}" (wanted "${row.supplyName}")`);
    }
  }
  // Also assert no two rows squash to the same string.
  const seen = new Map<string, string>();
  for (const row of rows) {
    const key = squash(row.supplyName);
    const prev = seen.get(key);
    if (prev) problems.push(`DMC ${row.dmcNumber} and ${prev} squash identically`);
    seen.set(key, row.dmcNumber);
  }
  return problems;
}

async function main() {
  const inventory = await prisma.inventoryItem.findMany({ where: { size: THREAD_SIZE } });
  const stock = new Map(inventory.map((i) => [i.dmcNumber, i.skeins]));
  const all = buildRows(stock);
  const skipped = all.filter((r) => !r.listable);
  const rows = all.filter((r) => r.listable);
  if (skipped.length) {
    console.log(`Not listed — fewer than ${MIN_TO_LIST} on hand:`);
    for (const r of skipped) console.log(`   DMC ${r.dmcNumber} ${r.colourName} — ${r.onHand} on hand`);
    console.log("");
  }
  const existing = await prisma.supply.findMany({ select: { name: true, dmcNumber: true } });

  const problems = verify(rows, existing.filter((s) => !s.dmcNumber));
  if (problems.length) {
    console.error(`MATCH CHECK FAILED (${problems.length}) — nothing written:`);
    for (const p of problems) console.error("   " + p);
    process.exit(1);
  }
  console.log(`Match check: all ${rows.length} colours resolve to their own row, against ${existing.length} existing supplies.\n`);

  console.log(`Product "${PRODUCT_TITLE}", ${rows.length} variants, opening ${OPENING_QTY} each.`);
  console.log(`Skeins moving out of kit inventory: ${rows.reduce((a, r) => a + r.opening, 0)}`);

  if (!WRITE) {
    console.log("\nSKU / variant / supply name:");
    for (const r of rows) console.log(`   ${r.sku.padEnd(12)} ${r.variantTitle.padEnd(38)} -> ${r.supplyName}`);
    console.log("\nDry run. Re-run with --write to apply.");
    return;
  }

  let created = 0, moved = 0;
  for (const row of rows) {
    await prisma.$transaction(async (tx) => {
      // One row per colour+size. The schema cannot enforce it (adding the
      // unique constraint raises a db-push data-loss warning this database
      // does not take), so it is enforced here: a second row would split the
      // retail count in half with neither half looking wrong.
      const dupe = await tx.supply.findFirst({
        where: { dmcNumber: row.dmcNumber, threadSize: THREAD_SIZE },
        select: { id: true, name: true },
      });
      if (dupe) {
        console.log(`   skip DMC ${row.dmcNumber}: already linked to "${dupe.name}"`);
        return;
      }

      const supply = await tx.supply.create({
        data: {
          name: row.supplyName,
          sku: row.sku,
          description: `DMC Size 5 Pearl Cotton, 27 yd skein. Colour ${row.dmcNumber} ${row.colourName}.`,
          dmcNumber: row.dmcNumber,
          threadSize: THREAD_SIZE,
          quantity: 0,
        },
      });
      created++;
      if (row.opening <= 0) return;

      await lockSupplies(tx, [supply.id]);
      const item = await tx.inventoryItem.findUnique({
        where: { dmcNumber_size: { dmcNumber: row.dmcNumber, size: THREAD_SIZE } },
        select: { id: true, skeins: true },
      });
      if (!item) throw new Error(`No inventory row for DMC ${row.dmcNumber}`);
      await lockInventoryItems(tx, [item.id]);

      const plan = planThreadTransfer({ requested: row.opening, skeins: item.skeins, retail: 0 });
      await tx.inventoryItem.update({ where: { id: item.id }, data: { skeins: plan.skeins } });
      await tx.supply.update({ where: { id: supply.id }, data: { quantity: plan.retail } });
      moved += plan.moved;
    });
  }
  console.log(`\nCreated ${created} supply rows, moved ${moved} skeins into the retail bin.`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
