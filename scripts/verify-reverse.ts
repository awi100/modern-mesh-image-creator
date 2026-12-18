/**
 * Prove the reversal write works, without reversing anything.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/verify-reverse.ts --invoice=18403
 *
 * The sibling of verify-receive.ts, and the same trick: receive an outstanding
 * order for real inside a transaction, reverse it for real, read back what
 * each step did, then throw so Postgres rolls the whole thing away. Nothing is
 * left behind.
 *
 * The property it is actually checking is a round trip. Receiving and
 * reversing move two things each — a stock column and a cost layer — and the
 * only convincing evidence that reversal is complete is that every one of
 * those numbers is exactly where it started, including the purchase order's
 * status. receipt-reversal.test.ts has the pure rules; this is the half only a
 * database can answer.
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
import { applyReceipt, reverseReceipt, ReversalRefused } from "../src/lib/receiving-write";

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

  // Every line, as billed: a full receipt, so the order reaches "received" and
  // the reversal has to put the status all the way back to "ordered".
  const arrived = new Map<string, number>(po.lines.map((l) => [l.id, l.quantity]));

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

  // Read outside the transaction, so the round-trip comparison is against what
  // is really on the shelf rather than against anything this script wrote.
  const before = new Map<string, number>();
  for (const p of plan.lines) before.set(stockKeyOf(p.target), await stockOf(prisma, p.target));

  console.log(
    `\n${po.supplier.name} — ${po.invoiceNumber}: receiving ${plan.lines.length} lines, ` +
      `${plan.totalUnits} units, $${plan.totalCost.toFixed(2)} (${po.status} -> ${statusAfter}), then reversing.\n`,
  );

  const checks: [string, boolean, string][] = [];
  const ck = (name: string, ok: boolean, detail = "") => checks.push([name, ok, detail]);

  try {
    await prisma.$transaction(
      async (tx) => {
        // ---- receive ---------------------------------------------------
        const { receiptId } = await applyReceipt(tx, {
          purchaseOrderId: po.id,
          sourceLines: po.lines,
          plan,
          receivedDate,
          dayLabel: day,
          location,
          note: "verify-reverse.ts — rolled back",
          costsEstimated: po.costsEstimated,
          statusAfter,
        });

        const stamped = await tx.costLayer.findMany({ where: { receiptId } });
        ck(
          "every layer the receipt created carries its receiptId",
          stamped.length === plan.lines.length,
          `${stamped.length} stamped vs ${plan.lines.length} planned`,
        );
        ck(
          "no layer was stamped with a different receipt",
          stamped.every((l) => l.receiptId === receiptId),
        );

        const received = new Map<string, number>();
        for (const p of plan.lines) received.set(stockKeyOf(p.target), await stockOf(tx, p.target));
        ck(
          "receiving raised every stock row",
          plan.lines.every(
            (p) => (received.get(stockKeyOf(p.target)) ?? 0) > (before.get(stockKeyOf(p.target)) ?? 0),
          ),
        );

        // ---- refusals, before the real one -----------------------------
        // Sell a unit out from under the receipt. Reversal must refuse rather
        // than drive the column negative.
        const probe = plan.lines[0];
        await decrement(tx, probe.target, probe.arrived);
        let refusedWhenSold = false;
        let refusalMentionsCount = false;
        try {
          await reverseReceipt(tx, {
            receiptId,
            reason: "should refuse",
            reversedAt: receivedDate,
          });
        } catch (e) {
          refusedWhenSold = e instanceof ReversalRefused;
          refusalMentionsCount =
            e instanceof ReversalRefused && e.problems.join(" ").includes("have left since");
        }
        ck("refuses when stock has gone since the receipt", refusedWhenSold);
        ck("and says how many went", refusalMentionsCount);

        // Put it back and carry on.
        await increment(tx, probe.target, probe.arrived);

        // A layer drawn on. Today nothing decrements `remaining`, which is
        // exactly why this is asserted rather than assumed.
        await tx.costLayer.update({
          where: { id: stamped[0].id },
          data: { remaining: stamped[0].remaining - 1 },
        });
        let refusedWhenConsumed = false;
        try {
          await reverseReceipt(tx, { receiptId, reason: "should refuse", reversedAt: receivedDate });
        } catch (e) {
          refusedWhenConsumed =
            e instanceof ReversalRefused && e.problems.join(" ").includes("already been drawn on");
        }
        ck("refuses a layer that has been drawn on", refusedWhenConsumed);
        await tx.costLayer.update({
          where: { id: stamped[0].id },
          data: { remaining: stamped[0].remaining },
        });

        // ---- reverse ---------------------------------------------------
        const result = await reverseReceipt(tx, {
          receiptId,
          reason: "verify-reverse.ts — rolled back",
          reversedAt: receivedDate,
        });

        ck(
          "zeroed one layer per received line",
          result.layersZeroed === plan.lines.length,
          `${result.layersZeroed} vs ${plan.lines.length}`,
        );
        ck(
          "took back exactly the units it put in",
          result.unitsRemoved === plan.totalUnits,
          `${result.unitsRemoved} vs ${plan.totalUnits}`,
        );
        ck(
          "took back exactly the cost it booked",
          Math.abs(result.costRemoved - plan.totalCost) < 0.02,
          `${result.costRemoved} vs ${plan.totalCost}`,
        );
        ck(
          `order status back to "${po.status}"`,
          result.statusAfter === po.status,
          `${result.statusAfter} vs ${po.status}`,
        );

        const after = new Map<string, number>();
        for (const p of plan.lines) after.set(stockKeyOf(p.target), await stockOf(tx, p.target));
        const restored = plan.lines.filter(
          (p) => after.get(stockKeyOf(p.target)) !== before.get(stockKeyOf(p.target)),
        );
        ck(
          "every stock row is back exactly where it started",
          restored.length === 0,
          restored.map((p) => p.label).join(", "),
        );

        const zeroed = await tx.costLayer.findMany({ where: { receiptId } });
        ck(
          "layers kept, not deleted",
          zeroed.length === plan.lines.length,
          `${zeroed.length} rows remain`,
        );
        ck(
          "both quantity AND remaining zeroed",
          zeroed.every((l) => l.quantity === 0 && l.remaining === 0),
        );
        ck(
          "the rate is left alone — it is what happened, not a quantity",
          zeroed.every((l) => l.landedUnitCost > 0),
        );
        ck("the reason is on the layer", zeroed.every((l) => (l.notes ?? "").includes("Reversed")));

        const receipt = await tx.receipt.findUniqueOrThrow({ where: { id: receiptId } });
        ck("receipt marked reversed with its reason", !!receipt.reversedAt && !!receipt.reversedReason);
        ck(
          "receipt lines kept, so the history still says what was booked",
          (await tx.receiptLine.count({ where: { receiptId } })) === plan.lines.length,
        );

        const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
        ck("order row reset too", order.status === po.status, order.status);

        // ---- reversing twice -------------------------------------------
        let refusedTwice = false;
        try {
          await reverseReceipt(tx, { receiptId, reason: "again", reversedAt: receivedDate });
        } catch (e) {
          refusedTwice =
            e instanceof ReversalRefused && e.problems.join(" ").includes("already reversed");
        }
        ck("refuses a second reversal", refusedTwice);

        // ---- and the line is receivable again ---------------------------
        const clash = await tx.receiptLine.count({
          where: { lineId: plan.lines[0].lineId, receipt: { reversedAt: null } },
        });
        ck("the reversed line no longer blocks a fresh receipt", clash === 0, `${clash} live rows`);

        throw new Rollback();
      },
      { timeout: 60000 },
    );
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }

  let failed = 0;
  for (const [name, ok, detail] of checks) {
    if (!ok) failed++;
    console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok || !detail ? "" : `   (${detail})`}`);
  }

  // Nothing may have survived the rollback.
  const leakedReceipts = await prisma.receipt.count({ where: { purchaseOrderId: po.id } });
  const leakedLayers = await prisma.costLayer.count({
    where: { lineId: { in: po.lines.map((l) => l.id) } },
  });
  const now = new Map<string, number>();
  for (const p of plan.lines) now.set(stockKeyOf(p.target), await stockOf(prisma, p.target));
  const stockUnchanged = plan.lines.every(
    (p) => now.get(stockKeyOf(p.target)) === before.get(stockKeyOf(p.target)),
  );
  const order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });

  console.log(
    `\n  rolled back: ${leakedReceipts} receipts, ${leakedLayers} cost layers, order "${order.status}", ` +
      `stock ${stockUnchanged ? "unchanged" : "CHANGED — INVESTIGATE"}`,
  );

  if (failed || leakedReceipts || leakedLayers || !stockUnchanged || order.status !== po.status) {
    console.log(`\n${failed} check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log(`\nall ${checks.length} checks passed, nothing written.`);
  }
}

type Db = Parameters<Parameters<typeof prisma.$transaction>[0]>[0] | typeof prisma;
type Target = { model: string; id: string; field: string };

const stockKeyOf = (t: Target) => `${t.model}:${t.id}:${t.field}`;

async function stockOf(db: Db, target: Target): Promise<number> {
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

async function move(db: Db, target: Target, by: number) {
  const data = { [target.field]: { increment: by } };
  if (target.model === "design") await db.design.update({ where: { id: target.id }, data });
  else if (target.model === "kitGroup") await db.kitGroup.update({ where: { id: target.id }, data });
  else if (target.model === "supply") await db.supply.update({ where: { id: target.id }, data });
}
const decrement = (db: Db, t: Target, by: number) => move(db, t, -by);
const increment = (db: Db, t: Target, by: number) => move(db, t, by);

main()
  .catch((e) => {
    process.exitCode = 1;
    console.error(e);
  })
  .finally(() => prisma.$disconnect());
