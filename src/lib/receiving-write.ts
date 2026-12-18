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
import { parseThreadKey, type ReceiptLocation, type ReceiptPlan } from "./receiving";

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
