/**
 * Receive a purchase order that is paid for and has been picked up.
 *
 * The mirror image of the importers. They are cost-only, because the goods
 * they record arrived months ago and are already counted. This is the one path
 * that turns an order into stock, and it is the only way an invoice loaded
 * with `"received": false` ever gets a cost layer.
 *
 *   # see what is outstanding
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/receive-invoice.ts --list
 *
 *   # plan a receipt (dry run — nothing is written)
 *   npx tsx ... scripts/receive-invoice.ts --invoice=18403 --date=2026-12-19 \
 *       --location=home --count="Tulips=26" --count="Hugo Spritz=125" ...
 *
 *   # or, when the physical count matched the invoice exactly
 *   npx tsx ... scripts/receive-invoice.ts --invoice=18403 --date=2026-12-19 \
 *       --location=home --all-as-billed --write
 *
 * Flags:
 *   --list                  every order still owing goods, with its lines
 *   --invoice=<number>      which order (add --supplier= / --invoice-date= if
 *                           the number alone is ambiguous)
 *   --date=YYYY-MM-DD       the day it was picked up. Defaults to today.
 *   --location=home|andover where the boxes landed. Required.
 *   --count="<line>=<n>"    units that ACTUALLY ARRIVED, repeatable. The line
 *                           is matched on supplierDescription.
 *   --counts=<file.json>    the same thing as { "<line>": <n>, ... }
 *   --all-as-billed         every line arrived exactly as invoiced. Only use
 *                           this when someone has counted and it is true.
 *   --allow-short           permit a line where fewer arrived than were billed
 *   --note="..."            free text onto the receipt
 *   --write                 actually do it
 *
 * WHY THE COUNT CANNOT BE DERIVED: Sanhome sends free extras — 50 becomes 52,
 * 100 becomes 105, 200 becomes 210 — so the invoice does not say how many are
 * in the box. The landed unit cost is the money divided by what ARRIVED, which
 * means a physical count is load-bearing, not paperwork.
 */

import { prisma } from "../src/lib/prisma";
import { businessToday, startOfBusinessDay } from "../src/lib/business-day";
import {
  isReceiptLocation,
  planReceipt,
  purchaseOrderStatusAfter,
  RECEIPT_LOCATIONS,
  type ReceivableLine,
  type ReceiptLocation,
} from "../src/lib/receiving";
import { round2 } from "../src/lib/costing";
import { applyReceipt } from "../src/lib/receiving-write";

/**
 * A purchase order's own dates are stored as `new Date("YYYY-MM-DD")` — UTC
 * midnight, a calendar date with no time of day. So they are rendered back
 * through toISOString, NOT through businessDayOf: reading UTC midnight as a
 * Boston instant lands at 7pm the previous evening and labels every invoice a
 * day early. The business-day rule is about cutoffs over real instants (see
 * business-day.ts); this is not one.
 */
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "(no date)");

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const opts = (name: string) =>
  argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));

const WRITE = flag("write");
const LIST = flag("list");
const ALL_AS_BILLED = flag("all-as-billed");
const ALLOW_SHORT = flag("allow-short");

/** Stop with a message. Named so the top-level catch can tell a refusal it has
 *  already printed from a real failure it has not. */
function die(message: string): never {
  console.error(`\n${message}\n`);
  process.exitCode = 1;
  const e = new Error(message);
  e.name = "Refused";
  throw e;
}

/** Every order with goods still owed, so you can find the one you just
 *  collected without knowing its number. */
async function list() {
  const orders = await prisma.purchaseOrder.findMany({
    where: { status: { in: ["ordered", "partial"] } },
    include: {
      supplier: { select: { name: true } },
      lines: { include: { receiptLines: { include: { receipt: true } } } },
    },
    orderBy: { orderDate: "asc" },
  });

  if (!orders.length) {
    console.log("Nothing outstanding — every purchase order is marked received.");
    return;
  }

  console.log(`${orders.length} purchase order(s) still owing goods:\n`);
  for (const po of orders) {
    const value = round2(
      po.lines.reduce((s, l) => s + l.quantity * l.unitCost + l.allocatedCost, 0),
    );
    console.log(
      `  ${(po.invoiceNumber ?? "(no number)").padEnd(22)} ${ymd(po.orderDate)}  ` +
        `${po.supplier.name.slice(0, 36).padEnd(36)} ${String(po.lines.length).padStart(3)} lines  ` +
        `$${value.toFixed(2).padStart(10)}  [${po.status}]`,
    );
    for (const l of po.lines) {
      const already = l.receiptLines
        .filter((r) => !r.receipt.reversedAt)
        .reduce((s, r) => s + r.quantity, 0);
      console.log(
        `      ${(l.supplierDescription ?? "(no description)").slice(0, 40).padEnd(40)} ` +
          `billed ${String(l.quantity).padStart(5)}  received ${String(already).padStart(5)}  ` +
          `${l.kind.padEnd(6)}${l.designId || l.kitGroupId || l.supplyId || l.threadKey ? "" : "  <-- NO TARGET"}`,
      );
    }
    console.log("");
  }
}

async function main() {
  if (LIST) return list();

  const invoiceNumber = opt("invoice");
  if (!invoiceNumber)
    die("Give --invoice=<number>, or --list to see what is outstanding.");

  const locationRaw = opt("location");
  if (!locationRaw || !isReceiptLocation(locationRaw))
    die(`Give --location=${RECEIPT_LOCATIONS.join("|")}. The market tote is not a receive destination: stock reaches it only as an explicit transfer out of home.`);
  const location: ReceiptLocation = locationRaw;

  const day = opt("date") ?? businessToday();
  const receivedDate = startOfBusinessDay(day);
  if (!receivedDate) die(`--date=${day} is not a YYYY-MM-DD date.`);

  const supplierName = opt("supplier");
  const invoiceDate = opt("invoice-date");

  const candidates = await prisma.purchaseOrder.findMany({
    where: {
      invoiceNumber,
      ...(supplierName ? { supplier: { name: supplierName } } : {}),
      ...(invoiceDate ? { orderDate: new Date(invoiceDate) } : {}),
    },
    include: {
      supplier: { select: { name: true } },
      lines: {
        orderBy: { createdAt: "asc" },
        include: { receiptLines: { include: { receipt: true } } },
      },
    },
  });

  if (!candidates.length)
    die(`No purchase order ${invoiceNumber}${supplierName ? ` from ${supplierName}` : ""}${invoiceDate ? ` dated ${invoiceDate}` : ""}.`);
  if (candidates.length > 1)
    die(
      `${candidates.length} purchase orders match ${invoiceNumber} — add --supplier= and --invoice-date=:\n` +
        candidates
          .map((c) => `  ${c.supplier.name}  ${ymd(c.orderDate)}`)
          .join("\n"),
    );

  const po = candidates[0];

  // ---- what arrived -------------------------------------------------------
  const byDescription = new Map<string, typeof po.lines>();
  for (const l of po.lines) {
    const d = l.supplierDescription ?? l.id;
    byDescription.set(d, [...(byDescription.get(d) ?? []), l]);
  }

  const counts = new Map<string, number>();
  const countProblems: string[] = [];

  const take = (desc: string, n: number) => {
    const hits = byDescription.get(desc);
    if (!hits) {
      countProblems.push(`--count "${desc}": no line on this invoice is called that`);
      return;
    }
    if (hits.length > 1) {
      countProblems.push(
        `--count "${desc}": ${hits.length} lines share that description — this invoice cannot be received by description`,
      );
      return;
    }
    counts.set(hits[0].id, n);
  };

  if (ALL_AS_BILLED) {
    for (const l of po.lines) counts.set(l.id, l.quantity);
  }

  const countsFile = opt("counts");
  if (countsFile) {
    const raw = JSON.parse(
      await (await import("node:fs/promises")).readFile(countsFile, "utf8"),
    ) as Record<string, number>;
    for (const [desc, n] of Object.entries(raw)) take(desc, n);
  }

  for (const spec of opts("count")) {
    const at = spec.lastIndexOf("=");
    if (at < 0) {
      countProblems.push(`--count "${spec}": expected "<line description>=<units>"`);
      continue;
    }
    take(spec.slice(0, at).trim(), Number(spec.slice(at + 1)));
  }

  if (!counts.size)
    die(
      `Nothing to receive: give --count="<line>=<units>" per line, --counts=<file.json>, or ` +
        `--all-as-billed.\n\nThe lines on ${po.invoiceNumber} are:\n` +
        po.lines
          .map((l) => `  "${l.supplierDescription ?? l.id}" — ${l.quantity} billed`)
          .join("\n"),
    );

  // ---- plan ---------------------------------------------------------------
  const receivable: ReceivableLine[] = po.lines.map((l) => ({
    id: l.id,
    kind: l.kind,
    designId: l.designId,
    kitGroupId: l.kitGroupId,
    supplyId: l.supplyId,
    threadKey: l.threadKey,
    label: l.supplierDescription ?? l.id,
    quantity: l.quantity,
    unitCost: l.unitCost,
    allocatedCost: l.allocatedCost,
    alreadyReceived: l.receiptLines
      .filter((r) => !r.receipt.reversedAt)
      .reduce((s, r) => s + r.quantity, 0),
  }));

  const plan = planReceipt({ lines: receivable, arrived: counts, location });

  console.log(
    `\n${po.supplier.name} — invoice ${po.invoiceNumber} dated ${ymd(po.orderDate)} [${po.status}]`,
  );
  console.log(`receiving into ${location}, dated ${day}\n`);

  console.log(
    `  ${"line".padEnd(40)} ${"billed".padStart(7)} ${"arrived".padStart(8)} ` +
      `${"was/unit".padStart(10)} ${"now/unit".padStart(10)} ${"line cost".padStart(11)}  column`,
  );
  for (const p of plan.lines) {
    const was = po.lines.find((l) => l.id === p.lineId)!;
    console.log(
      `  ${p.label.slice(0, 40).padEnd(40)} ${String(p.billed).padStart(7)} ${String(p.arrived).padStart(8)} ` +
        `${was.landedUnitCost.toFixed(4).padStart(10)} ${p.unitCost.toFixed(4).padStart(10)} ` +
        `${p.lineCost.toFixed(2).padStart(11)}  ${p.target.model}.${p.target.field}` +
        (p.difference > 0 ? `  +${p.difference} free` : p.difference < 0 ? `  ${p.difference} SHORT` : ""),
    );
  }

  console.log(
    `\n  ${plan.lines.length} line(s), ${plan.totalUnits} units, $${plan.totalCost.toFixed(2)} of cost layers`,
  );

  if (plan.nothingArrived.length)
    console.log(
      `\nNOT ON THIS RECEIPT (0 arrived, so the line stays open):\n` +
        plan.nothingArrived.map((n) => `  ${n}`).join("\n"),
    );
  if (plan.extraLines.length)
    console.log(
      `\nFREE EXTRAS — the money is unchanged, so every unit of these lines gets cheaper:\n` +
        plan.extraLines.map((n) => `  ${n}`).join("\n"),
    );
  if (plan.shortLines.length)
    console.log(
      `\nSHORT — fewer arrived than were billed. The line's whole cost is spread over what came,\n` +
        `so each unit reads DEARER. If the supplier owes a credit, record that as its own\n` +
        `adjusting layer rather than leaving it buried in this rate.\n` +
        plan.shortLines.map((n) => `  ${n}`).join("\n"),
    );

  const blocking = [...countProblems, ...plan.problems];
  if (plan.shortLines.length && !ALLOW_SHORT)
    blocking.push(`short line(s) present — re-run with --allow-short once you have checked them`);

  if (blocking.length) {
    console.log(`\nREFUSING — nothing will be written:`);
    for (const b of blocking) console.log(`  ${b}`);
    process.exitCode = 1;
    return;
  }

  // What the order's status becomes once this is booked.
  const receivedAfter = po.lines.map((l) => {
    const already = receivable.find((r) => r.id === l.id)!.alreadyReceived;
    return { quantity: l.quantity, receivedTotal: already + (counts.get(l.id) ?? 0) };
  });
  const statusAfter = purchaseOrderStatusAfter(receivedAfter);
  console.log(`\n  purchase order status: ${po.status} -> ${statusAfter}`);

  if (!WRITE) {
    console.log(`\nDRY RUN — nothing written. Re-run with --write.`);
    return;
  }

  // ---- write --------------------------------------------------------------
  // One transaction: the receipt, the cost layers and the stock columns move
  // together or not at all. Half of this applied is worse than none — stock
  // with no layer reads as free inventory, and a layer with no stock inflates
  // the valuation of goods nobody has.
  //
  // The body lives in src/lib/receiving-write.ts so that a page or an API
  // route would apply a receipt exactly as this does, and so that it can be
  // exercised against the real schema inside a transaction that is rolled
  // back. See scripts/verify-receive.ts.
  const result = await prisma.$transaction(
    (tx) =>
      applyReceipt(tx, {
        purchaseOrderId: po.id,
        sourceLines: po.lines,
        plan,
        receivedDate,
        dayLabel: day,
        location,
        note: opt("note"),
        costsEstimated: po.costsEstimated,
        statusAfter,
      }),
    { timeout: 30000 },
  );

  console.log(
    `\nreceived. receipt ${result.receiptId}: ${plan.lines.length} lines, ${plan.totalUnits} units, ` +
      `$${plan.totalCost.toFixed(2)} of cost layers, order now "${statusAfter}".`,
  );
}

main()
  .catch((e) => {
    process.exitCode = 1;
    if (e instanceof Error && e.name !== "Refused") console.error(e.stack ?? e.message);
  })
  .finally(() => prisma.$disconnect());
