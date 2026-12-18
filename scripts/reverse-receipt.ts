/**
 * Undo a receipt booked by scripts/receive-invoice.ts.
 *
 *   # what has been received, and which of those can still be undone
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/reverse-receipt.ts --list
 *
 *   # plan it (dry run — nothing is written)
 *   npx tsx ... scripts/reverse-receipt.ts --receipt=<id> --reason="counted the wrong box"
 *
 *   # do it
 *   npx tsx ... scripts/reverse-receipt.ts --receipt=<id> --reason="..." --write
 *
 * Flags:
 *   --list              every receipt on record, with whether it can be reversed
 *   --receipt=<id>      which one. Also accepts an invoice number when that
 *                       order has exactly one un-reversed receipt.
 *   --reason="..."      why. Required — a correction with no reason is a
 *                       number that changed and nobody can explain.
 *   --write             actually do it
 *
 * WHAT THIS IS NOT FOR. Reversal says "these goods were never here". Goods
 * that arrived and then left are a sale or a write-off; reversing those would
 * delete the evidence that they were ever in the building, and the guard that
 * refuses it is the stock comparison in src/lib/receipt-reversal.ts.
 */

import { prisma } from "../src/lib/prisma";
import { businessToday, startOfBusinessDay } from "../src/lib/business-day";
import { reverseReceipt, ReversalRefused } from "../src/lib/receiving-write";
import { planReversal, type ReversibleLayer } from "../src/lib/receipt-reversal";
import { isReceiptLocation, stockTargetFor } from "../src/lib/receiving";

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

/** Refuse with a message, without the stack the top-level catch would print. */
function die(message: string): never {
  const e = new Error(message);
  e.name = "Refused";
  console.error(`\n${message}\n`);
  throw e;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

async function list() {
  const receipts = await prisma.receipt.findMany({
    orderBy: { receivedDate: "desc" },
    select: {
      id: true,
      receivedDate: true,
      location: true,
      reversedAt: true,
      reversedReason: true,
      notes: true,
      purchaseOrder: {
        select: { invoiceNumber: true, status: true, supplier: { select: { name: true } } },
      },
      lines: { select: { quantity: true } },
      costLayers: { select: { quantity: true, landedUnitCost: true } },
    },
  });

  if (!receipts.length) {
    console.log("\nNo receipts on record. Nothing has been received yet.\n");
    return;
  }

  console.log(`\n${receipts.length} receipt(s):\n`);
  for (const r of receipts) {
    const units = r.lines.reduce((s, l) => s + l.quantity, 0);
    const value = r.costLayers.reduce((s, l) => s + l.quantity * l.landedUnitCost, 0);
    console.log(
      `  ${r.id}  ${ymd(r.receivedDate)}  ${r.purchaseOrder.supplier.name} ` +
        `${r.purchaseOrder.invoiceNumber ?? "(no number)"}  into ${r.location}`,
    );
    console.log(
      `      ${units} units, ${r.costLayers.length} layer(s), $${value.toFixed(2)}` +
        (r.reversedAt
          ? `  — REVERSED ${ymd(r.reversedAt)}: ${r.reversedReason ?? ""}`
          : r.costLayers.length === 0
            ? `  — CANNOT be reversed: no layer carries this receipt's id`
            : `  — reversible`),
    );
  }
  console.log();
}

async function main() {
  if (flag("list")) return list();

  const want = opt("receipt");
  if (!want) die("Which receipt? Pass --receipt=<id>, or --list to see them.");

  const reason = opt("reason");
  if (!reason || !reason.trim())
    die('Pass --reason="why". A correction with no reason is a number that changed and nobody can explain.');

  // Accept an invoice number as a convenience, but only when it is
  // unambiguous: picking one of several receipts for someone would undo a
  // shipment they did not name.
  let receiptId = want;
  const byId = await prisma.receipt.findUnique({ where: { id: want }, select: { id: true } });
  if (!byId) {
    const matches = await prisma.receipt.findMany({
      where: { reversedAt: null, purchaseOrder: { invoiceNumber: want } },
      select: { id: true, receivedDate: true },
    });
    if (matches.length === 0) die(`No receipt "${want}", and no un-reversed receipt on invoice ${want}.`);
    if (matches.length > 1)
      die(
        `Invoice ${want} has ${matches.length} un-reversed receipts ` +
          `(${matches.map((m) => `${m.id} ${ymd(m.receivedDate)}`).join(", ")}). Name one with --receipt=<id>.`,
      );
    receiptId = matches[0].id;
  }

  const receipt = await prisma.receipt.findUniqueOrThrow({
    where: { id: receiptId },
    select: {
      id: true,
      receivedDate: true,
      location: true,
      reversedAt: true,
      notes: true,
      purchaseOrderId: true,
      purchaseOrder: {
        select: { invoiceNumber: true, status: true, supplier: { select: { name: true } } },
      },
      lines: { select: { quantity: true } },
    },
  });

  if (!isReceiptLocation(receipt.location))
    die(`Receipt location "${receipt.location}" is neither home nor andover.`);
  const location = receipt.location as "home" | "andover";

  const layers = await prisma.costLayer.findMany({
    where: { receiptId: receipt.id },
    select: {
      id: true,
      quantity: true,
      remaining: true,
      landedUnitCost: true,
      kind: true,
      designId: true,
      kitGroupId: true,
      supplyId: true,
      threadKey: true,
      line: { select: { supplierDescription: true } },
    },
  });

  const reversible: ReversibleLayer[] = layers.map((l) => ({
    id: l.id,
    quantity: l.quantity,
    remaining: l.remaining,
    landedUnitCost: l.landedUnitCost,
    label: l.line?.supplierDescription ?? l.id,
    target: stockTargetFor(
      {
        kind: l.kind,
        designId: l.designId,
        kitGroupId: l.kitGroupId,
        supplyId: l.supplyId,
        threadKey: l.threadKey,
      },
      location,
    ),
  }));

  // The same readings the write path takes, so the dry run and the real thing
  // decide on the same evidence.
  const stock = await readStockForPreview(reversible);

  const plan = planReversal({
    receiptId: receipt.id,
    reversedAt: receipt.reversedAt,
    layers: reversible,
    stock,
    receiptLineUnits: receipt.lines.reduce((s, l) => s + l.quantity, 0),
  });

  console.log(
    `\nReceipt ${receipt.id}\n` +
      `  ${receipt.purchaseOrder.supplier.name} ${receipt.purchaseOrder.invoiceNumber ?? "(no number)"}` +
      `, received ${ymd(receipt.receivedDate)} into ${location}, order currently "${receipt.purchaseOrder.status}"\n` +
      `  reason: ${reason}\n`,
  );

  console.log(`  ${plan.layers.length} layer(s) to zero, ${plan.totalUnits} units, $${plan.totalCost.toFixed(2)}:`);
  for (const row of plan.stock)
    console.log(
      `    ${row.labels.join(", ").slice(0, 44).padEnd(44)} ` +
        `${row.target.model}.${row.target.field}  ${row.onHand} -> ${row.onHand - row.take}` +
        (row.labels.length > 1 ? `   (${row.labels.length} layers on this row)` : ""),
    );

  if (plan.problems.length) {
    console.log(`\n  REFUSED:`);
    for (const p of plan.problems) console.log(`    - ${p}`);
    die("Nothing written.");
  }

  if (!flag("write")) {
    console.log(`\n  DRY RUN — nothing written. Re-run with --write to apply.\n`);
    return;
  }

  // Dated at the start of the Boston day, like every other date here, so the
  // reversal falls inside an `asOf` count taken for that day rather than five
  // hours into the next one. See src/lib/business-day.ts.
  const today = businessToday();
  const reversedAt = startOfBusinessDay(today);
  if (!reversedAt) die(`could not read today's date ("${today}")`);

  // Re-planned inside the transaction from rows it reads itself; everything
  // above is a preview. A sale between the preview and the press is exactly
  // what the guard exists for.
  const result = await prisma.$transaction(
    (tx) =>
      reverseReceipt(tx, {
        receiptId: receipt.id,
        reason: reason.trim(),
        reversedAt,
      }),
    { timeout: 30000 },
  );

  console.log(
    `\nreversed. ${result.layersZeroed} layer(s) zeroed, ${result.unitsRemoved} units taken back out, ` +
      `$${result.costRemoved.toFixed(2)} off the books, order now "${result.statusAfter}".\n`,
  );
}

/** Current counts for the rows a reversal would touch. Preview only. */
async function readStockForPreview(layers: ReversibleLayer[]) {
  const out: { target: NonNullable<ReversibleLayer["target"]>; onHand: number }[] = [];
  const seen = new Set<string>();
  for (const l of layers) {
    if (!l.target) continue;
    const k = `${l.target.model}:${l.target.id}:${l.target.field}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const t = l.target;
    let row: Record<string, unknown> | null = null;
    if (t.model === "design") row = await prisma.design.findUnique({ where: { id: t.id } });
    else if (t.model === "kitGroup") row = await prisma.kitGroup.findUnique({ where: { id: t.id } });
    else if (t.model === "supply") row = await prisma.supply.findUnique({ where: { id: t.id } });
    else {
      const [dmcNumber, size] = t.id.split("-");
      row = await prisma.inventoryItem.findUnique({
        where: { dmcNumber_size: { dmcNumber, size: Number(size) } },
      });
    }
    const v = row?.[t.field];
    if (typeof v === "number") out.push({ target: t, onHand: v });
  }
  return out;
}

main()
  .catch((e) => {
    process.exitCode = 1;
    if (e instanceof ReversalRefused) console.error(`\nREFUSED:\n  - ${e.problems.join("\n  - ")}\n`);
    else if (e instanceof Error && e.name !== "Refused") console.error(e.stack ?? e.message);
  })
  .finally(() => prisma.$disconnect());
