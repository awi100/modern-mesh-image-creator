// Server half of keeping a design's layers: storing them on save and handing
// them to the editor on open. The rules are in layer-persistence.ts.

import pako from "pako";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { PixelGrid } from "@/lib/color-utils";
import { checkSavedLayers, decodeSavedLayers, encodeSavedLayers, mapSavedLayerCells, type SavedLayers } from "@/lib/layer-persistence";

/** The app client, or a transaction (how scripts/verify-design-layers.ts runs it). */
type Db = Pick<Prisma.TransactionClient, "designLayers">;

function inflateGrid(pixelData: Uint8Array): PixelGrid | null {
  try {
    return JSON.parse(pako.inflate(pixelData, { to: "string" }));
  } catch {
    return null;
  }
}

/**
 * Store the editor's layers alongside the flat grid it just saved.
 *
 * Never fails the save: the flat grid is the design, and it has already been
 * written. A stack that doesn't match it is not stored, so the stale one stays
 * behind and the editor ignores it on open.
 */
export async function storeDesignLayers(
  designId: string,
  layerData: unknown,
  pixelData: Uint8Array,
  width: unknown,
  height: unknown,
  db: Db = prisma,
): Promise<void> {
  if (typeof layerData !== "string" || !layerData) return;
  if (typeof width !== "number" || typeof height !== "number") return;
  try {
    const bytes = Buffer.from(layerData, "base64");
    const flat = inflateGrid(pixelData);
    const check = flat ? checkSavedLayers(decodeSavedLayers(bytes), flat, width, height) : { ok: false as const, reason: "flat grid unreadable" };
    if (!check.ok) {
      console.warn("[design layers] not stored:", { designId, reason: check.reason });
      return;
    }
    await db.designLayers.upsert({
      where: { designId },
      create: { designId, data: bytes },
      update: { data: bytes },
    });
  } catch (e) {
    console.error("[design layers] store failed:", { designId, error: e instanceof Error ? e.message : String(e) });
  }
}

/** The saved layers for the editor, or null to open the flat grid as before. */
export async function loadDesignLayers(designId: string, flat: PixelGrid, width: number, height: number, db: Db = prisma): Promise<SavedLayers | null> {
  try {
    const row = await db.designLayers.findUnique({ where: { designId } });
    if (!row) return null;
    const check = checkSavedLayers(decodeSavedLayers(row.data), flat, width, height);
    if (!check.ok) {
      console.warn("[design layers] not restored:", { designId, reason: check.reason });
      return null;
    }
    return check.saved;
  } catch (e) {
    console.error("[design layers] load failed:", { designId, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** Give a copied design the same layers, when the original's still match it. */
export async function copyDesignLayers(fromId: string, toId: string, pixelData: Uint8Array, width: number, height: number, db: Db = prisma): Promise<void> {
  try {
    const row = await db.designLayers.findUnique({ where: { designId: fromId } });
    if (!row) return;
    const flat = inflateGrid(pixelData);
    if (!flat || !checkSavedLayers(decodeSavedLayers(row.data), flat, width, height).ok) return;
    await db.designLayers.create({ data: { designId: toId, data: row.data } });
  } catch (e) {
    console.error("[design layers] copy failed:", { fromId, toId, error: e instanceof Error ? e.message : String(e) });
  }
}

/** Rewrite a design's stored layers through a cell mapping (a color swap). */
export async function remapDesignLayers(
  designId: string,
  newPixelData: Uint8Array,
  width: number,
  height: number,
  fn: (cell: string | null) => string | null,
  db: Db = prisma,
): Promise<void> {
  try {
    const row = await db.designLayers.findUnique({ where: { designId } });
    if (!row) return;
    const decoded = decodeSavedLayers(row.data) as SavedLayers | null;
    if (!decoded || !Array.isArray(decoded.layers)) return;
    const mapped = mapSavedLayerCells(decoded, fn);
    const flat = inflateGrid(newPixelData);
    // Only store it if the swap leaves the stack matching the new grid; if the
    // stack was already stale, leaving it alone keeps it ignored.
    if (!flat || !checkSavedLayers(mapped, flat, width, height).ok) return;
    await db.designLayers.update({ where: { designId }, data: { data: Buffer.from(encodeSavedLayers(mapped)) } });
  } catch (e) {
    console.error("[design layers] remap failed:", { designId, error: e instanceof Error ? e.message : String(e) });
  }
}
