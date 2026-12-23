import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { isAuthenticated } from "@/lib/session";
import { countStitchesByColor } from "@/lib/color-utils";
import { calculateYarnUsage, MeshCount, getKitSkeinCount } from "@/lib/yarn-calculator";
import pako from "pako";
import { lockDesigns } from "@/lib/order-lock";
import { setKits, adjustKits, moveKits, lockKitGroups } from "@/lib/kit-group";
import { labelStockChange, describeDesignPatch, manualNote, pageFromReferer } from "@/lib/stock-log";
import { storeDesignLayers } from "@/lib/design-layers";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;

    const design = await prisma.design.findUnique({
      where: { id },
      include: {
        folder: true,
        tags: {
          include: {
            tag: true,
          },
        },
      },
    });

    if (!design) {
      return NextResponse.json({ error: "Design not found" }, { status: 404 });
    }

    // Decompress pixel data
    let grid: (string | null)[][] = [];
    if (design.pixelData) {
      try {
        const decompressed = pako.inflate(design.pixelData);
        const jsonStr = new TextDecoder().decode(decompressed);
        grid = JSON.parse(jsonStr);
      } catch {
        // If decompression fails, it might be stored as plain JSON
        const jsonStr = design.pixelData.toString();
        grid = JSON.parse(jsonStr);
      }
    }

    return NextResponse.json({
      ...design,
      pixelData: undefined,
      grid,
      tags: design.tags.map((dt) => dt.tag),
    });
  } catch (error) {
    console.error("Error fetching design:", error);
    return NextResponse.json(
      { error: "Failed to fetch design" },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let versionChecked = false;
  try {
    const { id } = await params;
    const body = await request.json();
    versionChecked = typeof body?.expectedVersion === "number";

    const {
      name,
      widthInches,
      heightInches,
      meshCount,
      gridWidth,
      gridHeight,
      pixelData,
      stitchType,
      bufferPercent,
      referenceImageUrl,
      referenceImageOpacity,
      folderId,
      isDraft,
      tagIds,
      previewImageUrl,
      layerData,
      expectedVersion,
    } = body;

    // Convert base64 to Buffer
    const pixelDataBuffer = pixelData
      ? Buffer.from(pixelData, "base64")
      : undefined;

    // Precompute kit summary from pixel data
    let kitColorCount: number | undefined;
    let kitSkeinCount: number | undefined;
    let colorsUsed: string | undefined;
    let totalStitches: number | undefined;
    if (pixelDataBuffer) {
      try {
        const decompressed = pako.inflate(pixelDataBuffer, { to: "string" });
        const grid: (string | null)[][] = JSON.parse(decompressed);
        const stitchCounts = countStitchesByColor(grid);
        // Calculate total stitches
        totalStitches = 0;
        for (const count of stitchCounts.values()) {
          totalStitches += count;
        }
        const yarnUsage = calculateYarnUsage(
          stitchCounts,
          (meshCount || 14) as MeshCount,
          (stitchType || "continental") as "continental" | "basketweave",
          bufferPercent ?? 20
        );
        kitColorCount = yarnUsage.length;
        kitSkeinCount = getKitSkeinCount(yarnUsage, (meshCount || 14) as MeshCount);
        // Store the DMC numbers used (stitchCounts is a Map)
        colorsUsed = JSON.stringify(Array.from(stitchCounts.keys()));
      } catch (e) {
        console.error("Error computing kit summary:", e);
      }
    }

    // Log what we're about to save
    console.log("[PUT /api/designs] Saving:", {
      id,
      name,
      gridWidth,
      gridHeight,
      hasPixelData: !!pixelDataBuffer,
      pixelDataSize: pixelDataBuffer?.length,
      totalStitches,
      kitColorCount,
    });

    // Update design (increment version for offline sync conflict detection).
    // An offline replay sends the version its edits were made on; the write
    // then only happens if the design is still at that version, so a stale
    // snapshot can never land on top of a newer save (P2025 → 409 below).
    const design = await prisma.design.update({
      where: typeof expectedVersion === "number" ? { id, version: expectedVersion } : { id },
      data: {
        name,
        widthInches,
        heightInches,
        meshCount,
        gridWidth,
        gridHeight,
        pixelData: pixelDataBuffer,
        stitchType,
        bufferPercent,
        referenceImageUrl,
        referenceImageOpacity,
        folderId,
        isDraft,
        previewImageUrl,
        kitColorCount,
        kitSkeinCount,
        colorsUsed,
        totalStitches,
        version: { increment: 1 },
      },
      include: {
        folder: true,
        tags: {
          include: {
            tag: true,
          },
        },
      },
    });

    // The editor's separate layers, beside the flat grid just written. Only
    // when the grid itself was saved: the two must describe the same picture.
    if (pixelDataBuffer) {
      await storeDesignLayers(id, layerData, pixelDataBuffer, gridWidth, gridHeight);
    }

    // Sync print version if grid data changed
    if (pixelDataBuffer) {
      try {
        const printVersion = await prisma.design.findUnique({
          where: { printVersionOf: id },
          select: { id: true },
        });
        if (printVersion) {
          await prisma.design.update({
            where: { id: printVersion.id },
            data: {
              pixelData: pixelDataBuffer,
              widthInches,
              heightInches,
              meshCount,
              gridWidth,
              gridHeight,
              kitColorCount,
              kitSkeinCount,
              colorsUsed,
              totalStitches,
              previewImageUrl: null, // Clear so it regenerates
            },
          });
        }
      } catch (e) {
        console.error("Error syncing print version:", e);
      }
    }

    // Update tags if provided
    if (tagIds !== undefined) {
      // Remove existing tags
      await prisma.designTag.deleteMany({
        where: { designId: id },
      });

      // Add new tags
      if (tagIds.length > 0) {
        await prisma.designTag.createMany({
          data: tagIds.map((tagId: string) => ({ designId: id, tagId })),
        });
      }
    }

    console.log("[PUT /api/designs] Save SUCCESS:", {
      id: design.id,
      name: design.name,
      updatedAt: design.updatedAt,
    });

    return NextResponse.json({
      ...design,
      pixelData: undefined,
      tags: design.tags.map((dt) => dt.tag),
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025" &&
      versionChecked
    ) {
      return NextResponse.json(
        { error: "This design was saved elsewhere after these changes were made.", code: "VERSION_CONFLICT" },
        { status: 409 }
      );
    }
    // Get ID again for logging (may have failed earlier)
    let designIdForLog = "unknown";
    try {
      const { id } = await params;
      designIdForLog = id;
    } catch {}

    console.error("[PUT /api/designs] Save failed:", {
      designId: designIdForLog,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      timestamp: new Date().toISOString(),
    });
    return NextResponse.json(
      { error: "Failed to update design", details: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const permanent = searchParams.get("permanent") === "true";

    if (permanent) {
      // Permanent delete - actually remove from database
      await prisma.design.delete({
        where: { id },
      });
    } else {
      // Soft delete - move to trash (also soft-delete print version)
      await prisma.design.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await prisma.design.updateMany({
        where: { printVersionOf: id },
        data: { deletedAt: new Date() },
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting design:", error);
    return NextResponse.json(
      { error: "Failed to delete design" },
      { status: 500 }
    );
  }
}

// PATCH for partial updates (folder, canvas printed counter, kits ready, restore from trash)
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

    // Validate & coerce all counter fields to integers up front. These feed
    // Prisma atomic increments and Math.max clamps; a string or NaN would
    // corrupt the stored count (e.g. 3 + "5" -> "35") or throw a 500.
    const numericFields = [
      "kitsReady", "canvasPrinted",
      "marketKitsReady", "marketCanvasPrinted", "canvasAndover", "kitsAndover",
      "canvasPrintedDelta", "kitsReadyDelta",
      "marketTransferKitsDelta", "marketTransferCanvasDelta",
      "andoverTransferDelta", "canvasAndoverDelta", "kitsAndoverDelta",
      "marketKitsDelta", "marketCanvasDelta",
    ] as const;
    for (const field of numericFields) {
      if (body[field] !== undefined) {
        const n = Number(body[field]);
        if (!Number.isInteger(n)) {
          return NextResponse.json({ error: `${field} must be an integer` }, { status: 400 });
        }
        body[field] = n;
      }
    }

    // "Want N in Boston": null clears the override and goes back to the house
    // default, so it is read with `in` — sending null has to be distinguishable
    // from not sending the field at all. Returns undefined when absent.
    const parseTarget = (field: string): number | null | undefined | "bad" => {
      if (!(field in body)) return undefined;
      const raw = body[field];
      if (raw === null || raw === "") return null;
      const n = Number(raw);
      return Number.isInteger(n) && n >= 0 ? n : "bad";
    };

    // Both are checked here, before ANY write. A pooled design's kit target is
    // written to the group further down, so validating it there would let a
    // body with a good kit target and a bad canvas one save the first and still
    // return 400 — the page would toast a failure over a value that stuck.
    const targets = {
      restockTarget: parseTarget("restockTarget"),
      kitRestockTarget: parseTarget("kitRestockTarget"),
    } as const;
    for (const [field, parsed] of Object.entries(targets)) {
      if (parsed === "bad") {
        return NextResponse.json({ error: `${field} must be a non-negative integer or null` }, { status: 400 });
      }
    }

    // Said once, here, before the pooled branch below strips the kit keys out
    // of the body. Every stock write in this handler is labelled with it, so
    // the stock log can say what was asked for and from which page.
    const stockNote = manualNote(describeDesignPatch(body), pageFromReferer(request.headers.get("referer")));

    // Kit stock for a grouped design lives on the group, not on this design.
    // Apply any kit field here and strip it from the body, so everything below
    // runs on canvas fields alone and can stay unaware of pools.
    //
    // Canvases are untouched: only the thread is interchangeable, so a Comm Ave
    // sale still needs a Comm Ave canvas.
    const grouped = await prisma.design.findUnique({ where: { id }, select: { kitGroupId: true } });
    let kitPool: { name: string; home: number; market: number; andover: number } | null = null;
    if (grouped?.kitGroupId) {
      // The kit TARGET lives on the group too, and for the same reason the
      // counts do: it is compared against the pool, so a per-member number
      // would have three members each ask for the whole pool's shortfall.
      const kitTarget = targets.kitRestockTarget as number | null | undefined;
      if (kitTarget !== undefined) {
        await prisma.kitGroup.update({
          where: { id: grouped.kitGroupId },
          data: { kitRestockTarget: kitTarget },
        });
      }
      delete body.kitRestockTarget;

      const KIT_KEYS = [
        "kitsReady", "marketKitsReady", "kitsAndover",
        "kitsReadyDelta", "marketKitsDelta", "kitsAndoverDelta", "marketTransferKitsDelta",
      ] as const;
      const touchesKits =
        KIT_KEYS.some((k) => body[k] !== undefined) || body.canvasMove?.kind === "kit";

      if (touchesKits) {
        await prisma.$transaction(async (tx) => {
          await lockKitGroups(tx, [grouped.kitGroupId!]);
          await labelStockChange(tx, "manual", stockNote);
          if (body.kitsReady !== undefined) await setKits(tx, id, "home", body.kitsReady);
          if (body.marketKitsReady !== undefined) await setKits(tx, id, "market", body.marketKitsReady);
          if (body.kitsAndover !== undefined) await setKits(tx, id, "andover", body.kitsAndover);
          if (body.kitsReadyDelta !== undefined) await adjustKits(tx, id, "home", body.kitsReadyDelta);
          if (body.marketKitsDelta !== undefined) await adjustKits(tx, id, "market", body.marketKitsDelta);
          if (body.kitsAndoverDelta !== undefined) await adjustKits(tx, id, "andover", body.kitsAndoverDelta);
          // Positive = home -> tote; negative = tote -> home.
          if (body.marketTransferKitsDelta !== undefined) {
            const q = Math.trunc(body.marketTransferKitsDelta);
            if (q > 0) await moveKits(tx, id, "home", "market", q);
            else if (q < 0) await moveKits(tx, id, "market", "home", -q);
          }
          if (body.canvasMove?.kind === "kit") {
            const mv = body.canvasMove;
            await moveKits(tx, id, mv.from, mv.to, Math.floor(Number(mv.qty)));
          }
        });
        const g = await prisma.kitGroup.findUnique({ where: { id: grouped.kitGroupId } });
        if (g) kitPool = { name: g.name, home: g.kitsReady, market: g.marketKitsReady, andover: g.kitsAndover };
      }

      for (const k of KIT_KEYS) delete body[k];
      if (body.canvasMove?.kind === "kit") {
        // Handled above; nothing is left for the canvas mover to do.
        const updated = await prisma.design.findUnique({ where: { id }, include: { folder: true } });
        return NextResponse.json({ ...updated, moved: 0, kitPool });
      }
    }

    const data: Record<string, unknown> = {};

    // Restore from trash (also restore print version)
    if (body.restore === true) {
      data.deletedAt = null;
      await prisma.design.updateMany({
        where: { printVersionOf: id },
        data: { deletedAt: null },
      });
    }

    // Archive / unarchive (also cascades to the print version so it stays in
    // sync and out of any exports).
    if (body.archived !== undefined) {
      const archivedAt = body.archived ? new Date() : null;
      data.archivedAt = archivedAt;
      await prisma.design.updateMany({
        where: { printVersionOf: id },
        data: { archivedAt },
      });
    }

    // Not Live: printed but not for sale yet. Marking Not Live also clears the
    // WIP draft flag (it's past draft) and the archived flag; marking Live
    // clears notLiveAt. Cascades to the print version.
    if (body.notLive !== undefined) {
      const notLiveAt = body.notLive ? new Date() : null;
      data.notLiveAt = notLiveAt;
      if (body.notLive) {
        data.isDraft = false;
        data.archivedAt = null;
      }
      await prisma.design.updateMany({
        where: { printVersionOf: id },
        data: { notLiveAt },
      });
    }

    if (body.name !== undefined) {
      data.name = body.name;
    }

    if (body.folderId !== undefined) {
      data.folderId = body.folderId;
    }

    if (body.skillLevel !== undefined) {
      data.skillLevel = body.skillLevel || null;
    }

    if (body.sizeCategory !== undefined) {
      data.sizeCategory = body.sizeCategory || null;
    }

    if (body.excludeFromStockAlerts !== undefined) {
      data.excludeFromStockAlerts = !!body.excludeFromStockAlerts;
    }

    // Handle absolute value updates for counters
    if (body.kitsReady !== undefined) {
      data.kitsReady = Math.max(0, body.kitsReady);
    }

    if (body.canvasPrinted !== undefined) {
      data.canvasPrinted = Math.max(0, body.canvasPrinted);
    }

    // Move stock between storage locations (home / market / andover), atomically
    // and clamped to what's available at the source.
    // { canvasMove: { kind?: "canvas"|"kit", from, to, qty } } (kind defaults to canvas).
    if (body.canvasMove !== undefined) {
      const kind = body.canvasMove?.kind === "kit" ? "kit" : "canvas";
      const FIELDS = {
        canvas: { home: "canvasPrinted", market: "marketCanvasPrinted", andover: "canvasAndover" },
        kit: { home: "kitsReady", market: "marketKitsReady", andover: "kitsAndover" },
      } as const;
      const LOC_FIELD: Record<string, string> = FIELDS[kind];
      const from = body.canvasMove?.from;
      const to = body.canvasMove?.to;
      const qty = Math.floor(Number(body.canvasMove?.qty));
      if (!LOC_FIELD[from] || !LOC_FIELD[to] || from === to) {
        return NextResponse.json({ error: "Move needs distinct from/to locations (home, market, andover)" }, { status: 400 });
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        return NextResponse.json({ error: "Move quantity must be a positive number" }, { status: 400 });
      }
      const fromField = LOC_FIELD[from];
      const toField = LOC_FIELD[to];
      const moved = await prisma.$transaction(async (tx) => {
        // Lock the row BEFORE reading it. findUnique takes no lock, and Prisma
        // runs at READ COMMITTED, so two concurrent moves both read the same
        // "available", both clamp to it, and both apply their decrement — a
        // double-tapped "-> Home" with 3 at Andover ends at Andover -3 / home 6.
        // The Shopify paths already do this; the manual ones were missed.
        await lockDesigns(tx, [id]);
        await labelStockChange(tx, "manual", stockNote);
        const current = await tx.design.findUnique({
          where: { id },
          select: { canvasPrinted: true, marketCanvasPrinted: true, canvasAndover: true, kitsReady: true, marketKitsReady: true, kitsAndover: true },
        });
        if (!current) throw new Error("Design not found");
        const available = (current as Record<string, number>)[fromField];
        const m = Math.min(qty, available);
        if (m > 0) {
          const moveData: Record<string, unknown> = {
            [fromField]: { increment: -m },
            [toField]: { increment: m },
          };
          await tx.design.update({ where: { id }, data: moveData });
        }
        return m;
      });
      const updated = await prisma.design.findUnique({ where: { id }, include: { folder: true } });
      return NextResponse.json({ ...updated, moved });
    }

    // How many of this design we want on hand in Boston. null clears the
    // override and puts the design back on the house default, which is why
    // these are checked with `in` rather than `!== undefined` — sending null
    // has to be distinguishable from not sending the field at all.
    //
    // Canvases and kits carry separate numbers: they default differently (30
    // vs 10) and are picked up independently, so one column driving both meant
    // setting a canvas target silently moved the kit suggestion with it.
    for (const field of ["restockTarget", "kitRestockTarget"] as const) {
      // Deleted from the body above when the design is pooled, because the kit
      // target then lives on the group.
      if (!(field in body)) continue;
      const parsed = targets[field];
      if (parsed !== undefined && parsed !== "bad") data[field] = parsed;
    }

    // Direct set of the market-tote counts (does NOT touch online stock).
    // Used by "match kits to canvases", which adjusts the market count only.
    if (body.marketKitsReady !== undefined) {
      data.marketKitsReady = Math.max(0, body.marketKitsReady);
    }

    if (body.marketCanvasPrinted !== undefined) {
      data.marketCanvasPrinted = Math.max(0, body.marketCanvasPrinted);
    }

    // Direct set of Andover bulk storage (e.g. logging a bulk order).
    if (body.canvasAndover !== undefined) {
      data.canvasAndover = Math.max(0, Math.floor(body.canvasAndover));
    }
    if (body.kitsAndover !== undefined) {
      data.kitsAndover = Math.max(0, Math.floor(body.kitsAndover));
    }

    // Handle delta updates for counters using atomic increment
    // This prevents race conditions when multiple requests update simultaneously
    // Market transfer deltas move stock between main and the market tote,
    // conserving the total. Positive = main -> market ("bring to market" /
    // "restock the tote"); negative = market -> main ("return from market").
    const hasMarketTransfer = body.marketTransferKitsDelta !== undefined ||
                              body.marketTransferCanvasDelta !== undefined;

    // Andover transfer moves canvases between Andover storage and home,
    // conserving the total. Positive = Andover -> home ("restock from Andover");
    // negative = home -> Andover ("return to storage").
    const hasAndoverUpdate = body.andoverTransferDelta !== undefined ||
                             body.canvasAndoverDelta !== undefined ||
                             body.kitsAndoverDelta !== undefined;

    const hasMarketOnlyDelta = body.marketKitsDelta !== undefined ||
                               body.marketCanvasDelta !== undefined;

    const hasDeltaUpdates = body.canvasPrintedDelta !== undefined ||
                            body.kitsReadyDelta !== undefined ||
                            hasMarketTransfer ||
                            hasMarketOnlyDelta ||
                            hasAndoverUpdate;

    if (hasDeltaUpdates) {
      // Use transaction for atomic delta updates with floor check
      const design = await prisma.$transaction(async (tx) => {
        await lockDesigns(tx, [id]);
        await labelStockChange(tx, "manual", stockNote);
        // First, get current values to check if delta would go negative
        const current = await tx.design.findUnique({
          where: { id },
          select: {
            canvasPrinted: true,
            kitsReady: true,
            marketKitsReady: true,
            marketCanvasPrinted: true,
            canvasAndover: true,
            kitsAndover: true,
          },
        });

        if (!current) {
          throw new Error("Design not found");
        }

        // Signed delta applied to the market tote ALONE — home is untouched.
        // This is how "- removes from the tote" is expressed. It used to be sent
        // as an absolute computed on the client (market - 1), which rewrote the
        // server's value from a stale snapshot: if a POS sale landed between the
        // render and the tap, one click both invented a kit and partly erased
        // the sale. A delta composes with whatever the server actually holds.
        if (body.marketKitsDelta !== undefined) {
          data.marketKitsReady = Math.max(0, current.marketKitsReady + body.marketKitsDelta);
        }
        if (body.marketCanvasDelta !== undefined) {
          data.marketCanvasPrinted = Math.max(0, current.marketCanvasPrinted + body.marketCanvasDelta);
        }

        // Andover -> home restock (or home -> Andover return), clamped so
        // neither side goes below 0.
        if (body.andoverTransferDelta !== undefined) {
          const requested = Math.trunc(body.andoverTransferDelta);
          const moved = requested >= 0
            ? Math.min(requested, current.canvasAndover)
            : -Math.min(-requested, current.canvasPrinted);
          if (moved !== 0) {
            data.canvasAndover = { increment: -moved };
            data.canvasPrinted = { increment: moved };
          }
        }

        // Receive/adjust Andover stock by a signed delta (clamped at 0).
        if (body.canvasAndoverDelta !== undefined) {
          const newVal = current.canvasAndover + body.canvasAndoverDelta;
          data.canvasAndover = newVal < 0 ? 0 : { increment: body.canvasAndoverDelta };
        }
        if (body.kitsAndoverDelta !== undefined) {
          const newVal = current.kitsAndover + body.kitsAndoverDelta;
          data.kitsAndover = newVal < 0 ? 0 : { increment: body.kitsAndoverDelta };
        }

        // Market transfers: clamp the moved quantity so neither side goes below 0.
        if (body.marketTransferKitsDelta !== undefined) {
          const requested = Math.trunc(body.marketTransferKitsDelta);
          // moving to market is limited by main stock; moving back is limited by market stock
          const moved = requested >= 0
            ? Math.min(requested, current.kitsReady)
            : -Math.min(-requested, current.marketKitsReady);
          if (moved !== 0) {
            data.kitsReady = { increment: -moved };
            data.marketKitsReady = { increment: moved };
          }
        }

        if (body.marketTransferCanvasDelta !== undefined) {
          const requested = Math.trunc(body.marketTransferCanvasDelta);
          const moved = requested >= 0
            ? Math.min(requested, current.canvasPrinted)
            : -Math.min(-requested, current.marketCanvasPrinted);
          if (moved !== 0) {
            data.canvasPrinted = { increment: -moved };
            data.marketCanvasPrinted = { increment: moved };
          }
        }

        // Calculate safe deltas (prevent going below 0)
        if (body.canvasPrintedDelta !== undefined) {
          const newVal = current.canvasPrinted + body.canvasPrintedDelta;
          if (newVal < 0) {
            // Clamp to 0 - set absolute value instead of increment
            data.canvasPrinted = 0;
          } else {
            data.canvasPrinted = { increment: body.canvasPrintedDelta };
          }
        }

        if (body.kitsReadyDelta !== undefined) {
          const newVal = current.kitsReady + body.kitsReadyDelta;
          if (newVal < 0) {
            data.kitsReady = 0;
          } else {
            data.kitsReady = { increment: body.kitsReadyDelta };
          }
        }

        // Apply all updates atomically
        return tx.design.update({
          where: { id },
          data,
          include: { folder: true },
        });
      });

      return NextResponse.json(design);
    }

    // Non-delta updates (absolute values only). A count set outright is the
    // write most worth explaining later, so when this one carries stock it
    // runs in a transaction that labels it. Without stock it stays a single
    // statement, since renaming or filing a design needs no label.
    const STOCK_COLUMNS = ["canvasPrinted", "marketCanvasPrinted", "canvasAndover", "kitsReady", "marketKitsReady", "kitsAndover"];
    const setsStock = STOCK_COLUMNS.some((f) => f in data);
    const design = setsStock
      ? await prisma.$transaction(async (tx) => {
          await lockDesigns(tx, [id]);
          await labelStockChange(tx, "manual", stockNote);
          return tx.design.update({ where: { id }, data, include: { folder: true } });
        })
      : await prisma.design.update({
          where: { id },
          data,
          include: {
            folder: true,
          },
        });

    return NextResponse.json(design);
  } catch (error) {
    console.error("Error updating design:", error);
    return NextResponse.json(
      { error: "Failed to update design" },
      { status: 500 }
    );
  }
}
