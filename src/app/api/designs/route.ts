import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { countStitchesByColor } from "@/lib/color-utils";
import { calculateYarnUsage, MeshCount, getKitSkeinCount } from "@/lib/yarn-calculator";
import { meshCountWhere } from "@/lib/mesh-filter";
import pako from "pako";
import { KIT_GROUP_INCLUDE, kitStockOf, kitTargetOf } from "@/lib/kit-group";
import { printVersionStatus, parsePrintOverrides } from "@/lib/print-version-status";
import { storeDesignLayers } from "@/lib/design-layers";

// All descendant folder IDs. Fetches the folder tree once and walks it in
// memory (avoids a serialized DB query per folder — the old N+1 pattern).
async function getDescendantFolderIds(folderId: string): Promise<string[]> {
  const all = await prisma.folder.findMany({ select: { id: true, parentId: true } });
  const childrenByParent = new Map<string, string[]>();
  for (const f of all) {
    if (!f.parentId) continue;
    const arr = childrenByParent.get(f.parentId);
    if (arr) arr.push(f.id); else childrenByParent.set(f.parentId, [f.id]);
  }
  const ids: string[] = [];
  const stack = [...(childrenByParent.get(folderId) || [])];
  while (stack.length) {
    const id = stack.pop()!;
    ids.push(id);
    const kids = childrenByParent.get(id);
    if (kids) stack.push(...kids);
  }
  return ids;
}

export async function GET(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const folderId = searchParams.get("folderId");
    const tagId = searchParams.get("tagId");
    const search = searchParams.get("search");
    const showDeleted = searchParams.get("deleted") === "true";
    const showArchived = searchParams.get("archived") === "true";
    // Not Live filter: "only" shows just not-live designs (their own gallery
    // section), "exclude" hides them (the main gallery). Default = include them
    // so the inventory Canvases/Kits tabs can still show their printed stock.
    const notLive = searchParams.get("notLive");
    const skillLevel = searchParams.get("skillLevel");
    const sizeCategory = searchParams.get("sizeCategory");

    const where: Record<string, unknown> = {};

    // Filter by deleted status
    if (showDeleted) {
      where.deletedAt = { not: null };
    } else {
      where.deletedAt = null;
    }

    // Archived designs are hidden from the main list (and every consumer of it)
    // unless explicitly requested via ?archived=true.
    if (showArchived) {
      where.archivedAt = { not: null };
    } else {
      where.archivedAt = null;
    }

    if (notLive === "only") {
      where.notLiveAt = { not: null };
    } else if (notLive === "exclude") {
      where.notLiveAt = null;
    }

    // Hide print versions from the main list — they're accessed via the original design
    where.printVersionOf = null;

    if (folderId === "null") {
      where.folderId = null;
    } else if (folderId) {
      // Include designs in this folder and all descendant subfolders
      const descendantIds = await getDescendantFolderIds(folderId);
      where.folderId = { in: [folderId, ...descendantIds] };
    }

    if (tagId) {
      where.tags = { some: { tagId } };
    }

    if (search) {
      where.name = { contains: search, mode: "insensitive" };
    }

    if (skillLevel) {
      where.skillLevel = skillLevel;
    }

    if (sizeCategory) {
      where.sizeCategory = sizeCategory;
    }

    const draftStatus = searchParams.get("draftStatus");
    if (draftStatus === "draft") {
      where.isDraft = true;
    } else if (draftStatus === "complete") {
      where.isDraft = false;
    }

    const meshCount = searchParams.get("meshCount");
    if (meshCount) {
      // Use the shared mesh filter so "order14"/"order13"/"order" views work
      // the same here as in /api/kits, /api/colors/usage, etc.
      Object.assign(where, meshCountWhere(meshCount));
    }

    const designs = await prisma.design.findMany({
      where,
      include: {
        folder: true,
        tags: {
          include: {
            tag: true,
          },
        },
        printVersion: {
          // The print COLOURS live on the print version row, not the design,
          // and nothing syncs them — so the gallery needs them to say whether
          // the print version has actually been worked on.
          select: { id: true, printColorOverrides: true },
        },
        ...KIT_GROUP_INCLUDE,
      },
      orderBy: { updatedAt: "desc" },
    });

    // What each print version last SENT to the printer: the time, and the
    // colours themselves. The colours are the point — "edited since print" has
    // to be a comparison of values, because the print version row's updatedAt
    // moves on every save and auto-save of the parent design.
    //
    // Two queries rather than a revision lookup per design (the gallery lists
    // hundreds) and rather than one query for every print revision ever (a
    // design reordered twenty times would carry twenty override blobs): group
    // for the newest timestamp per design, then fetch exactly those rows.
    const printVersionIds = designs
      .map((d) => d.printVersion?.id)
      .filter((id): id is string => !!id);
    const lastPrintedByDesign = new Map<string, Date>();
    const printedOverridesByDesign = new Map<string, Record<string, string> | null>();
    if (printVersionIds.length > 0) {
      const printed = await prisma.printColorRevision.groupBy({
        by: ["designId"],
        where: { designId: { in: printVersionIds }, source: "print" },
        _max: { createdAt: true },
      });
      for (const row of printed) {
        if (row._max.createdAt) lastPrintedByDesign.set(row.designId, row._max.createdAt);
      }
      const newest = [...lastPrintedByDesign.values()];
      if (newest.length > 0) {
        const rows = await prisma.printColorRevision.findMany({
          where: {
            designId: { in: [...lastPrintedByDesign.keys()] },
            source: "print",
            createdAt: { in: newest },
          },
          select: { designId: true, overrides: true, createdAt: true },
        });
        for (const row of rows) {
          // A timestamp shared by two designs would match both here, so pair
          // the row back to its own design before trusting it.
          if (lastPrintedByDesign.get(row.designId)?.getTime() !== row.createdAt.getTime()) continue;
          printedOverridesByDesign.set(row.designId, parsePrintOverrides(row.overrides));
        }
      }
    }

    // Transform tags
    const result = designs.map((design) => {
      // Kit counts are overwritten with the pool's when this design shares one,
      // so every list in the app shows what is actually on the shelf instead of
      // the zeroed columns a member carries. Canvas counts are untouched: only
      // the thread is interchangeable.
      //
      // Anything SUMMING these across designs must use totalKitStock, or one
      // pool counted once per member multiplies by the membership.
      const kits = kitStockOf(design);
      // Pooled designs report the pool's TARGET as well as its counts: the two
      // are compared against each other, so they have to come from the same
      // place or three members each ask for the whole pool's shortfall.
      const kitTarget = kitTargetOf(design);
      return {
        ...design,
        pixelData: undefined, // Don't send pixel data in list
        tags: design.tags.map((dt) => dt.tag),
        hasPrintVersion: !!design.printVersion,
        printVersionId: design.printVersion?.id || null,
        // The overrides themselves are not shipped: a full hex map per row is
        // bytes nothing on the page reads. The status is the readable form.
        printVersion: undefined,
        printStatus: printVersionStatus({
          hasPrintVersion: !!design.printVersion,
          overrides: parsePrintOverrides(design.printVersion?.printColorOverrides),
          lastPrintedAt: design.printVersion
            ? lastPrintedByDesign.get(design.printVersion.id) ?? null
            : null,
          printedOverrides: design.printVersion
            ? printedOverridesByDesign.get(design.printVersion.id) ?? null
            : null,
        }),
        kitsReady: kits.home,
        marketKitsReady: kits.market,
        kitsAndover: kits.andover,
        kitRestockTarget: kitTarget,
        kitPool: kits.shared
          ? { name: kits.groupName, members: kits.memberCount, contents: kits.contents }
          : null,
      };
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("Error fetching designs:", error);
    return NextResponse.json(
      { error: "Failed to fetch designs" },
      { status: 500 }
    );
  }
}

/** What a first save's answer needs of a design an earlier one created. */
function findCreated(id: string) {
  return prisma.design.findUnique({
    where: { id },
    select: { id: true, version: true, updatedAt: true, deletedAt: true },
  });
}

export async function POST(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let sentId: string | undefined;
  try {
    const body = await request.json();

    const {
      id,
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
      tagIds,
      layerData,
      isDraft,
      previewImageUrl,
    } = body;

    // Validate required fields up front so a bad request returns 400 rather
    // than throwing a 500 (e.g. Buffer.from(undefined) or a Prisma type error).
    if (typeof name !== "string" || !name.trim()) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }
    if (typeof pixelData !== "string" || !pixelData) {
      return NextResponse.json({ error: "pixelData is required" }, { status: 400 });
    }
    for (const [key, val] of Object.entries({ widthInches, heightInches, meshCount, gridWidth, gridHeight })) {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        return NextResponse.json({ error: `${key} must be a number` }, { status: 400 });
      }
    }

    // The editor picks a new design's id, so a first save sent twice (its
    // answer was lost) finds the design instead of making another. One in the
    // trash stays there: what was sent becomes a design of its own.
    if (typeof id === "string" && /^[0-9a-f-]{36}$/.test(id)) {
      const existing = await findCreated(id);
      if (existing && !existing.deletedAt) {
        return NextResponse.json({ ...existing, alreadyExists: true });
      }
      if (!existing) sentId = id;
    }

    // Convert base64 to Buffer
    const pixelDataBuffer = Buffer.from(pixelData, "base64");

    // Precompute kit summary from pixel data
    let kitColorCount = 0;
    let kitSkeinCount = 0;
    let totalStitches = 0;
    try {
      const decompressed = pako.inflate(pixelDataBuffer, { to: "string" });
      const grid: (string | null)[][] = JSON.parse(decompressed);
      const stitchCounts = countStitchesByColor(grid);
      // Calculate total stitches
      for (const count of stitchCounts.values()) {
        totalStitches += count;
      }
      const yarnUsage = calculateYarnUsage(
        stitchCounts,
        (meshCount || 14) as MeshCount,
        ((stitchType || "continental") as "continental" | "basketweave"),
        bufferPercent ?? 20
      );
      kitColorCount = yarnUsage.length;
      kitSkeinCount = getKitSkeinCount(yarnUsage, (meshCount || 14) as MeshCount);
    } catch (e) {
      console.error("Error computing kit summary:", e);
    }

    const design = await prisma.design.create({
      data: {
        id: sentId,
        name,
        widthInches,
        heightInches,
        meshCount,
        gridWidth,
        gridHeight,
        pixelData: pixelDataBuffer,
        stitchType: stitchType || "continental",
        // `??`, not `||`: the buffer slider goes to 0%, and a first save at 0%
        // was stored as 20% while its skein count above was worked out at 0%.
        bufferPercent: bufferPercent ?? 20,
        kitColorCount,
        kitSkeinCount,
        totalStitches,
        referenceImageUrl,
        referenceImageOpacity: referenceImageOpacity ?? 0.5,
        // The editor sends Draft/Complete with the first save; it was dropped,
        // so a design marked Complete before it was saved reopened as Draft.
        isDraft: typeof isDraft === "boolean" ? isDraft : undefined,
        // The editor sends the thumbnail with the first save. It was dropped
        // here and only arrived with the second save that used to follow
        // every first one, so once that went, a new design saved once showed
        // a blank card on Home and in the design picker.
        previewImageUrl: typeof previewImageUrl === "string" ? previewImageUrl : undefined,
        folderId,
        tags: tagIds
          ? {
              create: tagIds.map((tagId: string) => ({ tagId })),
            }
          : undefined,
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

    // A new design can already have layers (an image imported before the
    // first save), so keep them from the start.
    await storeDesignLayers(design.id, layerData, pixelDataBuffer, gridWidth, gridHeight);

    // Auto-create print version
    try {
      await prisma.design.create({
        data: {
          name: `${name} (Print)`,
          widthInches,
          heightInches,
          meshCount,
          gridWidth,
          gridHeight,
          pixelData: pixelDataBuffer,
          stitchType: stitchType || "continental",
          bufferPercent: bufferPercent ?? 20,
          kitColorCount,
          kitSkeinCount,
          totalStitches,
          folderId,
          printVersionOf: design.id,
        },
      });
    } catch (e) {
      console.error("Error auto-creating print version:", e);
    }

    return NextResponse.json({
      ...design,
      pixelData: undefined,
      tags: design.tags.map((dt) => dt.tag),
    });
  } catch (error) {
    if (
      sentId &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // The same first save, sent twice at once: the other one got there.
      const existing = await findCreated(sentId);
      if (existing) return NextResponse.json({ ...existing, alreadyExists: true });
    }
    console.error("[POST /api/designs] Create failed:", {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      timestamp: new Date().toISOString(),
    });
    return NextResponse.json(
      { error: "Failed to create design", details: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
