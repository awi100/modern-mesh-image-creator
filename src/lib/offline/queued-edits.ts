// Offline edits waiting in IndexedDB, as they meet the editor.
//
// An edit made offline is queued with the whole save body (pixels, layers,
// size, stitch type, buffer) and the server version it was made on. Until
// Dec 2026 the editor ignored the queue when it opened a design: it showed
// the server's copy, without those edits, and then lost them one of three
// ways. Its first online save deleted the queue ("this save carries the live
// design", which was only true of edits made in the same visit). Or the
// replay landed and the first save wrote the older copy over it. Or, still
// offline, its next save was merged into the waiting item and replaced its
// pixels, keeping the old version number, so the replay was accepted.
//
// So: when the waiting edits were made on the version the server still has,
// the editor opens THEM (`queuedEditToRestore`). Auto-save then discards or
// merges into only the items whose content the editor holds, the ones it
// queued itself or opened (`claimQueueItem`). Anything else replays on its
// own, and if the server has moved on it becomes a conflict for the dialog,
// never a silent loss.

import pako from "pako";
import type { SyncQueueItem } from "./db";
import { getLocalIdForServerId } from "./designStore";
import { discardQueuedUpdates, getSyncItemsForDesign } from "./syncQueue";

/** The server version the editor last saw for each design, in this tab. */
const knownVersions = new Map<string, number>();

/**
 * Record a design's server version: on opening it, and after every save.
 * An offline save is sent back with this as its expectedVersion. The
 * IndexedDB record's own serverVersion moves only when an auto-save in this
 * tab succeeds, so opening a design or pressing Save left it stale, and the
 * next offline edit was refused as a conflict it was not.
 */
export function noteServerVersion(designId: string, version: unknown) {
  if (typeof version === "number" && Number.isFinite(version)) {
    // The highest seen. A design's version only goes up, and two saves from
    // this tab can answer out of order (the Save button and an auto-save
    // retry, or a replay noted after two IndexedDB reads): taking the last
    // answer could move this back, and the next offline save would then be
    // made on a version already superseded, and refused as a conflict.
    const known = knownVersions.get(designId);
    if (known === undefined || version > known) knownVersions.set(designId, version);
  }
}

export function knownServerVersion(designId: string): number | undefined {
  return knownVersions.get(designId);
}

/** Queue items whose content the editor holds (it queued or opened them). */
const ownedItems = new Set<string>();

export function claimQueueItem(id: string) {
  ownedItems.add(id);
}

export function ownedQueueItems(): ReadonlySet<string> {
  return ownedItems;
}

/**
 * After a save from the editor lands: the queued edits it holds are in that
 * save, so replaying them would only be refused as out of date and come up
 * as a conflict. Auto-save did this; the Save button did not.
 */
export async function discardOwnedQueuedEdits(serverId: string): Promise<void> {
  const localId = await getLocalIdForServerId(serverId);
  if (localId) await discardQueuedUpdates(localId, ownedItems);
}

type Payload = Record<string, unknown>;

/**
 * Which waiting update, if any, the editor should open instead of the copy
 * it loaded from the server. The newest one that is still waiting, and only
 * when it was made on `serverVersion`, the version just loaded: then it is
 * that version plus the offline edits. When the server has moved on it is a
 * conflict, which the replay reports; opening it would hide the newer work.
 */
export function queuedEditToRestore(
  items: readonly SyncQueueItem[],
  serverVersion: number
): SyncQueueItem | null {
  // "processing" too: opening a design starts the background sync, which may
  // already be sending this item. Its replay carries the same edits on the
  // same version, so the editor should show them; if it shows the server's
  // older copy instead, its first save writes over the replay.
  const waiting = items.filter(
    (i) =>
      i.operation === "update" &&
      (i.status === "pending" || i.status === "failed" || i.status === "processing")
  );
  if (waiting.length === 0) return null;
  const newest = waiting.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
  const payload = newest.payload as Payload;
  if (typeof payload.pixelData !== "string") return null;
  if (payload.expectedVersion !== serverVersion) return null;
  return newest;
}

export interface QueuedEdit {
  name?: string;
  folderId?: string | null;
  isDraft?: boolean;
  widthInches: number;
  heightInches: number;
  meshCount: number;
  gridWidth: number;
  gridHeight: number;
  grid: (string | null)[][];
  /** The saved layers' bytes, decoded but not yet checked against `grid`. */
  layerBytes: Uint8Array | null;
  stitchType?: "continental" | "basketweave";
  bufferPercent?: number;
  referenceImageUrl?: string | null;
  referenceImageOpacity?: number;
}

function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** A queued save body as the editor can open it, or null if it is unreadable. */
export function decodeQueuedEdit(payload: object): QueuedEdit | null {
  const p = payload as Payload;
  const gridWidth = num(p.gridWidth);
  const gridHeight = num(p.gridHeight);
  const widthInches = num(p.widthInches);
  const heightInches = num(p.heightInches);
  const meshCount = num(p.meshCount);
  if (
    typeof p.pixelData !== "string" ||
    gridWidth === undefined || gridHeight === undefined ||
    widthInches === undefined || heightInches === undefined || meshCount === undefined
  ) {
    return null;
  }
  let grid: unknown;
  try {
    grid = JSON.parse(pako.inflate(base64ToBytes(p.pixelData), { to: "string" }));
  } catch {
    return null;
  }
  if (
    !Array.isArray(grid) ||
    grid.length !== gridHeight ||
    !grid.every((row) => Array.isArray(row) && row.length === gridWidth)
  ) {
    return null;
  }
  let layerBytes: Uint8Array | null = null;
  if (typeof p.layerData === "string") {
    try {
      layerBytes = base64ToBytes(p.layerData);
    } catch {
      layerBytes = null;
    }
  }
  return {
    name: typeof p.name === "string" ? p.name : undefined,
    folderId: typeof p.folderId === "string" ? p.folderId : p.folderId === null ? null : undefined,
    isDraft: typeof p.isDraft === "boolean" ? p.isDraft : undefined,
    widthInches,
    heightInches,
    meshCount,
    gridWidth,
    gridHeight,
    grid: grid as (string | null)[][],
    layerBytes,
    stitchType: p.stitchType === "continental" || p.stitchType === "basketweave" ? p.stitchType : undefined,
    bufferPercent: num(p.bufferPercent),
    referenceImageUrl: typeof p.referenceImageUrl === "string" ? p.referenceImageUrl : null,
    referenceImageOpacity: num(p.referenceImageOpacity),
  };
}

/**
 * The newest queued update for a design (local id), as a save body the
 * server will take without a version check: what the conflict dialog sends
 * for "Keep mine". It carries the layers, size, stitch type and buffer that
 * the IndexedDB record does not, so the server need not guess them.
 */
export function newestQueuedBody(items: readonly SyncQueueItem[]): Payload | null {
  const updates = items.filter((i) => i.operation === "update");
  if (updates.length === 0) return null;
  const newest = updates.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
  const body: Payload = { ...(newest.payload as Payload) };
  delete body.expectedVersion;
  delete body.offlineId;
  return typeof body.pixelData === "string" ? body : null;
}

/** Look up the update to open for a design (server id), if any. */
export async function findQueuedEditToRestore(
  serverId: string,
  serverVersion: number
): Promise<SyncQueueItem | null> {
  const localId = await getLocalIdForServerId(serverId);
  if (!localId) return null;
  return queuedEditToRestore(await getSyncItemsForDesign(localId), serverVersion);
}
