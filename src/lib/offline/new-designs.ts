// A new design left before its first save could reach the server: offline, or
// the server refused it. It waits in the queue as a "create" and is sent when
// the connection is back. Its body carries the id it will have (first-save.ts),
// so sending it again after an answer was lost does not make a second copy.

import { getDB, isIndexedDBAvailable, type SyncQueueItem } from "./db";
import { createOfflineDesign, purgeOfflineDesign } from "./designStore";
import { addToSyncQueue, markSuperseded, removeFromSyncQueue, retryFailedItem } from "./syncQueue";
import { getIsSyncing, isOnline, processQueue } from "./syncManager";

/** The parts of a first save's body the offline record needs. */
export interface NewDesignBody {
  id: string;
  name: string;
  folderId: string | null;
  isDraft: boolean;
  widthInches: number;
  heightInches: number;
  meshCount: number;
  pixelData: string;
  previewImageUrl: string;
}

async function queuedCreates(): Promise<SyncQueueItem[]> {
  const db = await getDB();
  return (await db.getAll("syncQueue")).filter((i) => i.operation === "create");
}

/** Keep a new design to send later. False if there is nowhere to keep it. */
export async function queueNewDesign(body: NewDesignBody): Promise<boolean> {
  if (!isIndexedDBAvailable()) return false;
  try {
    await dropQueuedNewDesign(body.id);
    const record = await createOfflineDesign({
      serverId: null,
      name: body.name,
      pixelData: Uint8Array.from(atob(body.pixelData), (c) => c.charCodeAt(0)),
      widthInches: body.widthInches,
      heightInches: body.heightInches,
      meshCount: body.meshCount,
      totalSold: 0,
      kitsReady: 0,
      canvasPrinted: 0,
      previewImageUrl: body.previewImageUrl,
      isDraft: body.isDraft,
      folderId: body.folderId,
      tags: [],
    });
    await addToSyncQueue("create", record.id, body);
    return true;
  } catch (error) {
    console.error("[New design] Could not keep it for later:", error);
    return false;
  }
}

/**
 * The editor has saved this design, or is queueing a newer picture of it:
 * the one waiting is out of date. One being sent right now cannot be deleted
 * under the replay, which is told not to follow it with an edit.
 */
export async function dropQueuedNewDesign(id: string): Promise<void> {
  if (!isIndexedDBAvailable()) return;
  for (const item of await queuedCreates()) {
    if ((item.payload as { id?: unknown }).id !== id) continue;
    if (item.status === "processing") {
      markSuperseded(item.id);
      continue;
    }
    await removeFromSyncQueue(item.id);
    await purgeOfflineDesign(item.designId);
  }
}

/** Send the new designs that are waiting, if any and if online. */
export async function sendQueuedNewDesigns(): Promise<void> {
  if (!isIndexedDBAvailable() || !isOnline()) return;
  try {
    const items = await queuedCreates();
    if (items.length === 0 || getIsSyncing()) return;
    // Out of retries last time, or cut off halfway by the tab closing. No
    // screen shows these, so they are never given up on.
    for (const item of items) {
      if (item.status !== "pending") await retryFailedItem(item.id);
    }
    await processQueue();
  } catch (error) {
    console.error("[New design] Could not send the ones waiting:", error);
  }
}
