/**
 * Prove the receiving write works, without receiving anything.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/verify-receive.ts --invoice=18403
 *
 * `applyReceipt` moves real stock and writes real cost layers, so the first
 * time anybody runs it for real is a bad moment to find out a column name is
 * wrong. This runs the ACTUAL function against the ACTUAL schema inside a
 * transaction, reads back everything it wrote, and then throws so Postgres
 * rolls the whole thing away. Nothing is left behind.
 *
 * It is not a substitute for receiving.test.ts — those are the pure rules.
 * This is the half that only a database can answer: do the columns exist, does
 * the compound key resolve, does the receipt actually move a design's count.
 */

import { prisma } from "../src/lib/prisma";
import { businessToday, startOfBusinessDay } from "../src/lib/business-day";
import {
  isReceiptLocation,
  planReceipt,
  purchaseOrderStatusAfter,
  type ReceivableLine,
  type ReceiptLocation,
} from "../src/lib/receiving";
import { applyReceipt } from "../src/lib/receiving-write";

const argv = process.argv.slice(2);
const opt = (n: string) => {
  const hit = argv.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.slice(n.length + 3) : null;
};

/** Thrown to roll the transaction back once the checks have run. */
class Rollback extends Error {}

async function main() {
  const invoiceNumber = opt("invoice") ?? "18403";
  const locationRaw = opt("location") ?? "home";
  if (!isReceiptLocation(locationRaw)) throw new Error(`bad --location=${locationRaw}`);
  const location: ReceiptLocation = locationRaw;

  const po = await prisma.purchaseOrder.findFirst({
    where: { invoiceNumber, status: { in: ["ordered", "partial"] } },
    include: {
      supplier: { select: { name: true } },
      lines: {
        orderBy: { createdAt: "asc" },
        include: { receiptLines: { include: { receipt: true } } },
      },
    },
  });
  if (!po) throw new Error(`no outstanding purchase order ${invoiceNumber}`);

  const day = opt("date") ?? businessToday();
  const receivedDate = startOfBusinessDay(day)!;

  // Deliberately lopsided: one line exactly as billed, one with free extras,
  // one left off the receipt entirely. All three paths at once.
  const arrived = new Map<string, number>();
  po.lines.forEach((l, i) => {
    if (i === po.lines.length - 1) return; // left off: tests a partial receipt
    arrived.set(l.id, i === 0 ? l.quantity + 3 : l.quantity);
  });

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

  const plan = planReceipt({ lines: receivable, arrived, location });
  if (plan.problems.length) throw new Error(`plan refused: ${plan.problems.join("; ")}`);

  const statusAfter = purchaseOrderStatusAfter(
    po.lines.map((l) => ({
      quantity: l.quantity,
      receivedTotal:
        receivable.find((r) => r.id === l.id)!.alreadyReceived + (arrived.get(l.id) ?? 0),
    })),
  );

  // Stock before, read OUTSIDE the transaction so the comparison is against
  // what is really on the shelf.
  const before = new Map<string, number>();
  for (const p of plan.lines) before.set(p.lineId, await stockOf(prisma, p.target));

  console.log(
    `\n${po.supplier.name} — ${po.invoiceNumber}: planning ${plan.lines.length} of ${po.lines.length} lines, ` +
      `${plan.totalUnits} units, $${plan.totalCost.toFixed(2)}; status would go ${po.status} -> ${statusAfter}\n`,
  );

  const checks: [string, boolean, string][] = [];
  try {
    await prisma.$transaction(
      async (tx) => {
        const { receiptId } = await applyReceipt(tx, {
          purchaseOrderId: po.id,
          sourceLines: po.lines,
          plan,
          receivedDate,
          dayLabel: day,
          location,
          note: "verify-receive.ts — rolled back",
          costsEstimated: po.costsEstimated,
          statusAfter,
        });

        const receipt = await tx.receipt.findUniqueOrThrow({
          where: { id: receiptId },
          include: { lines: true },
        });
        checks.push([
          "receipt booked with one line per planned line",
          receipt.lines.length === plan.lines.length,
          `${receipt.lines.length} vs ${plan.lines.length}`,
        ]);
        checks.push([
          "receipt carries the pickup date and location",
          receipt.receivedDate.getTime() === receivedDate.getTime() && receipt.location === location,
          `${receipt.receivedDate.toISOString()} / ${receipt.location}`,
        ]);

        for (const p of plan.lines) {
          const layers = await tx.costLayer.findMany({ where: { lineId: p.lineId } });
          checks.push([
            `${p.label}: exactly one cost layer`,
            layers.length === 1,
            `${layers.length}`,
          ]);
          const layer = layers[0];
          if (layer) {
            checks.push([
              `${p.label}: layer holds what ARRIVED (${p.arrived}), not what was billed (${p.billed})`,
              layer.quantity === p.arrived && layer.remaining === p.arrived,
              `quantity ${layer.quantity}, remaining ${layer.remaining}`,
            ]);
            checks.push([
              `${p.label}: layer x rate reconciles to the line's $${p.lineCost.toFixed(2)}`,
              Math.abs(layer.quantity * layer.landedUnitCost - p.lineCost) < 0.01,
              `${(layer.quantity * layer.landedUnitCost).toFixed(4)}`,
            ]);
            checks.push([
              `${p.label}: layer dated the pickup day`,
              layer.receivedAt.getTime() === receivedDate.getTime(),
              layer.receivedAt.toISOString(),
            ]);
          }

          const line = await tx.purchaseOrderLine.findUniqueOrThrow({ where: { id: p.lineId } });
          checks.push([
            `${p.label}: PO line's landedUnitCost rewritten to the receipt rate`,
            Math.abs(line.landedUnitCost - p.unitCost) < 1e-9,
            `${line.landedUnitCost}`,
          ]);

          const after = await stockOf(tx, p.target);
          checks.push([
            `${p.label}: ${p.target.model}.${p.target.field} ${before.get(p.lineId)} -> ${after}`,
            after === (before.get(p.lineId) ?? 0) + p.arrived,
            `expected +${p.arrived}`,
          ]);
        }

        const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
        checks.push([
          `order status is "${statusAfter}" (a line left off keeps it partial)`,
          order.status === statusAfter,
          order.status,
        ]);

        // The guard: a second receipt for the same lines must be refused.
        let refused = false;
        try {
          await applyReceipt(tx, {
            purchaseOrderId: po.id,
            sourceLines: po.lines,
            plan,
            receivedDate,
            dayLabel: day,
            location,
            costsEstimated: po.costsEstimated,
            statusAfter,
          });
        } catch (e) {
          refused = e instanceof Error && e.name === "AlreadyReceived";
        }
        checks.push(["receiving the same lines twice is refused", refused, `${refused}`]);

        throw new Rollback();
      },
      { timeout: 30000 },
    );
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }

  let failed = 0;
  for (const [name, ok, detail] of checks) {
    if (!ok) failed++;
    console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `   (${detail})`}`);
  }

  // Nothing may have survived the rollback.
  const leaked = await prisma.receipt.count({ where: { purchaseOrderId: po.id } });
  const layers = await prisma.costLayer.count({
    where: { lineId: { in: po.lines.map((l) => l.id) } },
  });
  const nowStock = new Map<string, number>();
  for (const p of plan.lines) nowStock.set(p.lineId, await stockOf(prisma, p.target));
  const stockUnchanged = plan.lines.every((p) => nowStock.get(p.lineId) === before.get(p.lineId));
  const order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });

  console.log(
    `\n  rolled back: ${leaked} receipts, ${layers} cost layers, order "${order.status}", ` +
      `stock ${stockUnchanged ? "unchanged" : "CHANGED — INVESTIGATE"}`,
  );

  if (failed || leaked || layers || !stockUnchanged || order.status !== po.status) {
    console.log(`\n${failed} check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log(`\nall ${checks.length} checks passed, nothing written.`);
  }
}

type Db = Parameters<Parameters<typeof prisma.$transaction>[0]>[0] | typeof prisma;

async function stockOf(
  db: Db,
  target: { model: string; id: string; field: string },
): Promise<number> {
  const read = async () => {
    switch (target.model) {
      case "design":
        return await db.design.findUnique({ where: { id: target.id } });
      case "kitGroup":
        return await db.kitGroup.findUnique({ where: { id: target.id } });
      case "supply":
        return await db.supply.findUnique({ where: { id: target.id } });
      default:
        return null;
    }
  };
  const row = (await read()) as Record<string, unknown> | null;
  return row ? Number(row[target.field] ?? 0) : 0;
}

main()
  .catch((e) => {
    process.exitCode = 1;
    console.error(e);
  })
  .finally(() => prisma.$disconnect());
