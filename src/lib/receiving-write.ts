/**
 * The write half of receiving. The planning half is receiving.ts, which is
 * pure; this is everything that touches the database.
 *
 * It lives here rather than inside the script so that the script and any
 * future page or route apply a receipt the SAME way. There is exactly one
 * place where stock and cost move together, and this is it.
 *
 * Takes a transaction client and never opens its own, so the caller decides
 * the boundary — which is also what lets the whole thing be exercised against
 * the real schema inside a transaction that is rolled back afterwards.
 */

import type { Prisma } from "@prisma/client";
import { labelStockChange } from "./stock-log";
import {
  isReceiptLocation,
  parseThreadKey,
  purchaseOrderStatusAfter,
  stockTargetFor,
  type ReceiptLocation,
  type ReceiptPlan,
} from "./receiving";
import {
  planReversal,
  stockKey,
  type ReversibleLayer,
  type StockReading,
} from "./receipt-reversal";

/** The purchase-order line a planned line came from, as stored. */
export interface SourceLine {
  id: string;
  kind: string;
  designId: string | null;
  kitGroupId: string | null;
  supplyId: string | null;
  threadKey: string | null;
}

export class AlreadyReceived extends Error {
  constructor(public readonly lineIds: string[]) {
    super(
      `A receipt was booked for ${lineIds.length} of these line(s) while this ran. Nothing written.`,
    );
    this.name = "AlreadyReceived";
  }
}

export async function applyReceipt(
  tx: Prisma.TransactionClient,
  args: {
    purchaseOrderId: string;
    sourceLines: SourceLine[];
    plan: ReceiptPlan;
    /** The instant the layers are dated — the start of the pickup day. */
    receivedDate: Date;
    /** That day as YYYY-MM-DD, for the layer's note. */
    dayLabel: string;
    location: ReceiptLocation;
    note?: string | null;
    /** From the order: true when freight and fees were allocated rather than
     *  billed per unit, which is every import we have. */
    costsEstimated: boolean;
    statusAfter: string;
  },
): Promise<{ receiptId: string }> {
  const { plan, sourceLines } = args;

  // Name the invoice on every stock log row this receipt writes.
  const po = await tx.purchaseOrder.findUnique({
    where: { id: args.purchaseOrderId },
    select: { invoiceNumber: true, supplier: { select: { name: true } } },
  });
  await labelStockChange(tx, "receipt", `Received ${po?.supplier.name ?? "supplier"} ${po?.invoiceNumber ?? args.purchaseOrderId} into ${args.location}`);

  // Re-read inside the transaction. A dry run may have been looked at for ten
  // minutes before anyone pressed go, and a line received in the meantime must
  // not be received again. This is the guard the @@unique([receiptId, lineId])
  // on ReceiptLine cannot give: that one is scoped to a SINGLE receipt, and a
  // partial shipment means one order can legitimately have several.
  const clash = await tx.receiptLine.findMany({
    where: { lineId: { in: plan.lines.map((p) => p.lineId) }, receipt: { reversedAt: null } },
    select: { lineId: true },
  });
  if (clash.length) throw new AlreadyReceived(clash.map((c) => c.lineId));

  const receipt = await tx.receipt.create({
    data: {
      purchaseOrderId: args.purchaseOrderId,
      receivedDate: args.receivedDate,
      location: args.location,
      notes: args.note ?? null,
    },
  });

  for (const p of plan.lines) {
    const src = sourceLines.find((l) => l.id === p.lineId);
    if (!src) throw new Error(`planned line ${p.lineId} is not on this purchase order`);

    await tx.receiptLine.create({
      data: { receiptId: receipt.id, lineId: p.lineId, quantity: p.arrived },
    });

    // The schema says landedUnitCost is "written at receipt time so it can
    // never drift from the layers it created". Honour that: the import's
    // figure was computed against the BILLED quantity and is now stale.
    await tx.purchaseOrderLine.update({
      where: { id: p.lineId },
      data: { landedUnitCost: p.unitCost },
    });

    await tx.costLayer.create({
      data: {
        lineId: p.lineId,
        // Stamped so this layer can be found again by the receipt that made
        // it. A partial shipment means one purchase line can carry several
        // layers, so `lineId` alone cannot say which receipt wrote which —
        // and without that a receipt cannot be reversed. See receipt-reversal.ts.
        receiptId: receipt.id,
        kind: src.kind,
        designId: src.designId,
        kitGroupId: src.kitGroupId,
        supplyId: src.supplyId,
        threadKey: src.threadKey,
        quantity: p.arrived,
        remaining: p.arrived,
        landedUnitCost: p.unitCost,
        receivedAt: args.receivedDate,
        source: "purchase",
        estimated: args.costsEstimated,
        notes:
          `Received ${args.dayLabel} into ${args.location}` +
          (p.difference !== 0
            ? `; ${p.arrived} arrived against ${p.billed} billed, so the line's ` +
              `$${p.lineCost.toFixed(2)} is spread over ${p.arrived} units.`
            : "."),
      },
    });

    // The stock column. Inside the same transaction as the layer above, so a
    // count can never exist without its cost or the other way round.
    switch (p.target.model) {
      case "design":
        await tx.design.update({
          where: { id: p.target.id },
          data: { [p.target.field]: { increment: p.arrived } },
        });
        break;
      case "kitGroup":
        await tx.kitGroup.update({
          where: { id: p.target.id },
          data: { [p.target.field]: { increment: p.arrived } },
        });
        break;
      case "supply":
        await tx.supply.update({
          where: { id: p.target.id },
          data: { [p.target.field]: { increment: p.arrived } },
        });
        break;
      case "inventoryItem": {
        const key = parseThreadKey(p.target.id);
        if (!key) throw new Error(`thread line "${p.label}" has an unreadable key "${p.target.id}"`);
        await tx.inventoryItem.upsert({
          where: { dmcNumber_size: { dmcNumber: key.dmcNumber, size: key.size } },
          update: { skeins: { increment: p.arrived } },
          create: { dmcNumber: key.dmcNumber, size: key.size, skeins: p.arrived },
        });
        break;
      }
    }
  }

  await tx.purchaseOrder.update({
    where: { id: args.purchaseOrderId },
    data: { status: args.statusAfter },
  });

  return { receiptId: receipt.id };
}

/** Thrown when the plan it was handed is no longer safe to apply. */
export class ReversalRefused extends Error {
  constructor(public readonly problems: string[]) {
    super(`Refusing to reverse: ${problems.join(" ")}`);
    this.name = "ReversalRefused";
  }
}

/**
 * Undo a receipt: zero the layers it created, take its units back out of the
 * stock columns, mark it reversed, and reset the order's status.
 *
 * Takes a transaction client, like `applyReceipt`, so the whole thing moves at
 * once or not at all. Half a reversal is strictly worse than none: stock put
 * back with its layer still live doubles the valuation, and a zeroed layer
 * with the stock still counted reads as free inventory.
 *
 * It re-plans INSIDE the transaction from rows it reads itself, and refuses on
 * any problem. The caller's dry-run plan may have been on screen for ten
 * minutes, and a sale in that window is exactly the thing being guarded
 * against.
 */
export async function reverseReceipt(
  tx: Prisma.TransactionClient,
  args: { receiptId: string; reason: string; reversedAt: Date },
): Promise<{ layersZeroed: number; unitsRemoved: number; costRemoved: number; statusAfter: string }> {
  const receipt = await tx.receipt.findUnique({
    where: { id: args.receiptId },
    select: {
      id: true,
      reversedAt: true,
      location: true,
      purchaseOrderId: true,
      lines: { select: { quantity: true } },
    },
  });
  if (!receipt) throw new ReversalRefused([`No receipt ${args.receiptId}.`]);

  const po = await tx.purchaseOrder.findUnique({
    where: { id: receipt.purchaseOrderId },
    select: { invoiceNumber: true, supplier: { select: { name: true } } },
  });
  await labelStockChange(tx, "receipt-reversal", `Reversed receipt of ${po?.supplier.name ?? "supplier"} ${po?.invoiceNumber ?? receipt.purchaseOrderId}: ${args.reason}`);

  const layers = await tx.costLayer.findMany({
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

  if (!isReceiptLocation(receipt.location))
    throw new ReversalRefused([`Receipt location "${receipt.location}" is not home or andover.`]);
  // Pulled into a local: the narrowing above does not survive into the
  // callback below.
  const location: ReceiptLocation = receipt.location;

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

  // Read every affected row's current count, so the plan can refuse rather
  // than drive a column negative.
  const stock = await readStock(tx, reversible);

  const plan = planReversal({
    receiptId: receipt.id,
    reversedAt: receipt.reversedAt,
    layers: reversible,
    stock,
    receiptLineUnits: receipt.lines.reduce((s, l) => s + l.quantity, 0),
  });
  if (plan.problems.length) throw new ReversalRefused(plan.problems);

  for (const row of plan.stock) {
    switch (row.target.model) {
      case "design":
        await tx.design.update({
          where: { id: row.target.id },
          data: { [row.target.field]: { decrement: row.take } },
        });
        break;
      case "kitGroup":
        await tx.kitGroup.update({
          where: { id: row.target.id },
          data: { [row.target.field]: { decrement: row.take } },
        });
        break;
      case "supply":
        await tx.supply.update({
          where: { id: row.target.id },
          data: { [row.target.field]: { decrement: row.take } },
        });
        break;
      case "inventoryItem": {
        const key = parseThreadKey(row.target.id);
        if (!key) throw new ReversalRefused([`unreadable thread key "${row.target.id}"`]);
        await tx.inventoryItem.update({
          where: { dmcNumber_size: { dmcNumber: key.dmcNumber, size: key.size } },
          data: { skeins: { decrement: row.take } },
        });
        break;
      }
    }
  }

  // Zeroed, not deleted, and both columns — see receipt-reversal.ts on why
  // `remaining` alone would leave a layer that still reports consumption.
  for (const l of plan.layers)
    await tx.costLayer.update({
      where: { id: l.id },
      data: {
        quantity: 0,
        remaining: 0,
        notes: `Reversed ${args.reversedAt.toISOString().slice(0, 10)}: ${args.reason}`,
      },
    });

  await tx.receipt.update({
    where: { id: receipt.id },
    data: { reversedAt: args.reversedAt, reversedReason: args.reason },
  });

  // The order owes goods again. Recomputed from the receipts that are still
  // standing, not assumed to be "ordered": a partial shipment may have had
  // several receipts and only one of them is coming off.
  const poLines = await tx.purchaseOrderLine.findMany({
    where: { purchaseOrderId: receipt.purchaseOrderId },
    select: {
      quantity: true,
      receiptLines: {
        where: { receipt: { reversedAt: null }, NOT: { receiptId: receipt.id } },
        select: { quantity: true },
      },
    },
  });
  const statusAfter = purchaseOrderStatusAfter(
    poLines.map((l) => ({
      quantity: l.quantity,
      receivedTotal: l.receiptLines.reduce((s, r) => s + r.quantity, 0),
    })),
  );
  await tx.purchaseOrder.update({
    where: { id: receipt.purchaseOrderId },
    data: { status: statusAfter },
  });

  return {
    layersZeroed: plan.layers.length,
    unitsRemoved: plan.totalUnits,
    costRemoved: plan.totalCost,
    statusAfter,
  };
}

/** Current counts for every row a reversal would touch. */
async function readStock(
  tx: Prisma.TransactionClient,
  layers: ReversibleLayer[],
): Promise<StockReading[]> {
  const out: StockReading[] = [];
  const seen = new Set<string>();
  for (const l of layers) {
    if (!l.target || seen.has(stockKey(l.target))) continue;
    seen.add(stockKey(l.target));
    const t = l.target;
    let onHand: number | undefined;
    switch (t.model) {
      case "design": {
        const r = await tx.design.findUnique({ where: { id: t.id } });
        onHand = r ? (r as unknown as Record<string, number>)[t.field] : undefined;
        break;
      }
      case "kitGroup": {
        const r = await tx.kitGroup.findUnique({ where: { id: t.id } });
        onHand = r ? (r as unknown as Record<string, number>)[t.field] : undefined;
        break;
      }
      case "supply": {
        const r = await tx.supply.findUnique({ where: { id: t.id } });
        onHand = r ? (r as unknown as Record<string, number>)[t.field] : undefined;
        break;
      }
      case "inventoryItem": {
        const key = parseThreadKey(t.id);
        const r = key
          ? await tx.inventoryItem.findUnique({
              where: { dmcNumber_size: { dmcNumber: key.dmcNumber, size: key.size } },
            })
          : null;
        onHand = r?.skeins;
        break;
      }
    }
    // Left out entirely when the row cannot be read, so planReversal reports a
    // missing count rather than being handed a zero it would treat as real.
    if (onHand !== undefined) out.push({ target: t, onHand });
  }
  return out;
}
