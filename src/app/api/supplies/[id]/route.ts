import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { lockSupplies, lockInventoryItems } from "@/lib/order-lock";
import { planThreadTransfer } from "@/lib/thread-transfer";
import { labelStockChange, describeSupplyPatch, manualNote, pageFromReferer } from "@/lib/stock-log";

/** A transfer asked for on a row that is not thread, or whose colour has no
 *  inventory row. A 400, not a 500 — the request is wrong, not the server. */
class ThreadTransferError extends Error {}

// GET - Fetch a single supply
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;

    const supply = await prisma.supply.findUnique({
      where: { id },
    });

    if (!supply) {
      return NextResponse.json({ error: "Supply not found" }, { status: 404 });
    }

    return NextResponse.json(supply);
  } catch (error) {
    console.error("Error fetching supply:", error);
    return NextResponse.json(
      { error: "Failed to fetch supply" },
      { status: 500 }
    );
  }
}

// PATCH - Update a supply
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const body = await request.json();

    // Validate numeric fields up front (a string/NaN would corrupt the count).
    for (const field of ["quantity", "quantityDelta", "marketQuantity", "marketTransferDelta", "andoverQuantity", "andoverQuantityDelta", "andoverTransferDelta", "threadTransferDelta"] as const) {
      if (body[field] !== undefined && !Number.isFinite(Number(body[field]))) {
        return NextResponse.json({ error: `${field} must be a number` }, { status: 400 });
      }
    }

    const updateData: Record<string, unknown> = {};

    if (body.name !== undefined) {
      if (typeof body.name !== "string" || !body.name.trim()) {
        return NextResponse.json({ error: "name must be a non-empty string" }, { status: 400 });
      }
      updateData.name = body.name.trim();
    }
    if (body.sku !== undefined) {
      updateData.sku = typeof body.sku === "string" ? (body.sku.trim() || null) : null;
    }
    if (body.description !== undefined) {
      updateData.description = typeof body.description === "string" ? (body.description.trim() || null) : null;
    }
    if (body.imageUrl !== undefined) {
      updateData.imageUrl = typeof body.imageUrl === "string" ? (body.imageUrl.trim() || null) : null;
    }
    if (body.quantity !== undefined) {
      updateData.quantity = Math.max(0, Math.floor(Number(body.quantity)));
    }
    if (body.marketQuantity !== undefined) {
      updateData.marketQuantity = Math.max(0, Math.floor(Number(body.marketQuantity)));
    }
    if (body.andoverQuantity !== undefined) {
      updateData.andoverQuantity = Math.max(0, Math.floor(Number(body.andoverQuantity)));
    }

    // How many of this supply we want on hand in Boston. null clears the
    // override and puts the row back on the name-derived house default, so
    // this is checked with `in` rather than `!== undefined` — sending null has
    // to be distinguishable from not sending the field at all.
    if ("restockTarget" in body) {
      const raw = body.restockTarget;
      if (raw === null || raw === "") {
        updateData.restockTarget = null;
      } else {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 0) {
          return NextResponse.json({ error: "restockTarget must be a non-negative integer or null" }, { status: 400 });
        }
        updateData.restockTarget = n;
      }
    }

    // Delta / transfer operations depend on the current row, so read and write
    // them inside a transaction to avoid lost updates under concurrency.
    const hasDelta = body.quantityDelta !== undefined || body.marketTransferDelta !== undefined ||
                     body.andoverQuantityDelta !== undefined || body.andoverTransferDelta !== undefined ||
                     body.threadTransferDelta !== undefined;

    // Filled in by the thread-transfer branch so the response can say how much
    // actually moved — a request clamped by an empty pile must not read as a
    // success, or she restocks the bin from thread that was never there.
    let threadTransfer: { moved: number; short: number; skeinsLeft: number } | null = null;

    const supply = await prisma.$transaction(async (tx) => {
      // Lock before reading: every branch below is read-modify-write and
      // READ COMMITTED lets two concurrent transfers both see the same stock.
      await lockSupplies(tx, [id]);
      // Says what was asked for and from which page, on the stock log row the
      // trigger writes if a count moves. A rename moves nothing and logs nothing.
      await labelStockChange(tx, "manual", manualNote(describeSupplyPatch(body), pageFromReferer(request.headers.get("referer"))));
      if (hasDelta) {
        const current = await tx.supply.findUnique({
          where: { id },
          select: { quantity: true, marketQuantity: true, andoverQuantity: true },
        });
        if (!current) {
          throw new Error("Record to update not found");
        }
        if (body.quantityDelta !== undefined) {
          const delta = Math.floor(Number(body.quantityDelta));
          updateData.quantity = Math.max(0, current.quantity + delta);
        }
        // Adjust the Andover bulk count directly.
        if (body.andoverQuantityDelta !== undefined) {
          const delta = Math.floor(Number(body.andoverQuantityDelta));
          updateData.andoverQuantity = Math.max(0, current.andoverQuantity + delta);
        }
        // Market transfer: move stock between main and the market tote,
        // conserving the total; clamped so neither side goes below 0.
        if (body.marketTransferDelta !== undefined) {
          const requested = Math.trunc(Number(body.marketTransferDelta));
          const base = updateData.quantity !== undefined ? (updateData.quantity as number) : current.quantity;
          const moved = requested >= 0
            ? Math.min(requested, base)
            : -Math.min(-requested, current.marketQuantity);
          if (moved !== 0) {
            updateData.quantity = Math.max(0, base - moved);
            updateData.marketQuantity = Math.max(0, current.marketQuantity + moved);
          }
        }
        // Andover transfer: positive = Andover -> home (pick up to restock),
        // negative = home -> Andover (return to bulk). Conserves the total.
        if (body.andoverTransferDelta !== undefined) {
          const requested = Math.trunc(Number(body.andoverTransferDelta));
          const homeBase = updateData.quantity !== undefined ? (updateData.quantity as number) : current.quantity;
          const andoverBase = updateData.andoverQuantity !== undefined ? (updateData.andoverQuantity as number) : current.andoverQuantity;
          const moved = requested >= 0
            ? Math.min(requested, andoverBase)
            : -Math.min(-requested, homeBase);
          if (moved !== 0) {
            updateData.andoverQuantity = Math.max(0, andoverBase - moved);
            updateData.quantity = Math.max(0, homeBase + moved);
          }
        }
      }
      // Thread transfer: move skeins between the kit pile (InventoryItem) and
      // this retail row, conserving the total. Only valid on a row that IS
      // thread — i.e. one carrying the dmcNumber/threadSize link.
      if (body.threadTransferDelta !== undefined) {
        const supply = await tx.supply.findUnique({
          where: { id },
          select: { dmcNumber: true, threadSize: true, quantity: true },
        });
        if (!supply) throw new Error("Record to update not found");
        if (!supply.dmcNumber || supply.threadSize === null) {
          throw new ThreadTransferError("This supply is not linked to a thread colour");
        }

        const item = await tx.inventoryItem.findUnique({
          where: { dmcNumber_size: { dmcNumber: supply.dmcNumber, size: supply.threadSize } },
          select: { id: true, skeins: true },
        });
        if (!item) {
          throw new ThreadTransferError(
            `No size ${supply.threadSize} inventory row for DMC ${supply.dmcNumber}`,
          );
        }
        // Lock the inventory side too: the clamp below is a read-modify-write
        // across two tables and lockSupplies only covers one of them.
        await lockInventoryItems(tx, [item.id]);
        const fresh = await tx.inventoryItem.findUnique({
          where: { id: item.id },
          select: { skeins: true },
        });

        const base = updateData.quantity !== undefined ? (updateData.quantity as number) : supply.quantity;
        const plan = planThreadTransfer({
          requested: Number(body.threadTransferDelta),
          skeins: fresh?.skeins ?? item.skeins,
          retail: base,
        });

        if (plan.moved !== 0) {
          await tx.inventoryItem.update({ where: { id: item.id }, data: { skeins: plan.skeins } });
          updateData.quantity = plan.retail;
        }
        threadTransfer = { moved: plan.moved, short: plan.short, skeinsLeft: plan.skeins };
      }

      return tx.supply.update({ where: { id }, data: updateData });
    });

    return NextResponse.json(threadTransfer ? { ...supply, threadTransfer } : supply);
  } catch (error) {
    if (error instanceof ThreadTransferError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Error updating supply:", error);

    if (error instanceof Error && error.message.includes("Record to update not found")) {
      return NextResponse.json({ error: "Supply not found" }, { status: 404 });
    }

    if (error instanceof Error && error.message.includes("Unique constraint")) {
      return NextResponse.json(
        { error: "A supply with this name already exists" },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { error: "Failed to update supply" },
      { status: 500 }
    );
  }
}

// DELETE - Delete a supply
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;

    await prisma.supply.delete({
      where: { id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting supply:", error);

    if (error instanceof Error && error.message.includes("Record to delete does not exist")) {
      return NextResponse.json({ error: "Supply not found" }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to delete supply" },
      { status: 500 }
    );
  }
}
