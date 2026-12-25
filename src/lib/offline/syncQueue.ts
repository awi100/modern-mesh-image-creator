import { getDB, type SyncQueueItem, type SyncOperation } from "./db";

export type { SyncQueueItem, SyncOperation };
import { v4 as uuidv4 } from "uuid";

// Maximum retry attempts before marking as failed
export const MAX_RETRIES = 5;

// Add an operation to the sync queue
export async function addToSyncQueue(
  operation: SyncOperation,
  designId: string,
  payload: object,
  /**
   * Only merge into a waiting item with one of these ids. The editor passes
   * the items whose content it holds: merging its save into an item queued
   * in an earlier visit replaced that item's pixels with the editor's, and
   * the edits made in that visit were gone.
   */
  mergeable?: ReadonlySet<string>
): Promise<SyncQueueItem> {
  const db = await getDB();

  // Check for existing pending operation for this design
  const existingItems = await db.getAllFromIndex("syncQueue", "by-designId", designId);
  const pendingItem = existingItems.find(
    (item) => item.status === "pending" && (!mergeable || mergeable.has(item.id))
  );

  if (pendingItem) {
    // Merge with existing pending operation
    if (operation === "delete") {
      // Delete supersedes all other operations
      const updated: SyncQueueItem = {
        ...pendingItem,
        operation: "delete",
        payload: {},
        timestamp: Date.now(),
      };
      await db.put("syncQueue", updated);
      return updated;
    }

    if (pendingItem.operation === "create" && operation === "update") {
      // Update after create - just update the create payload
      const updated: SyncQueueItem = {
        ...pendingItem,
        payload: { ...pendingItem.payload, ...payload },
        timestamp: Date.now(),
      };
      await db.put("syncQueue", updated);
      return updated;
    }

    if (pendingItem.operation === "update" && operation === "update") {
      // Merge updates. Keep the FIRST expectedVersion: the server version
      // the earliest of these offline edits was made on top of.
      const earlier = (pendingItem.payload as { expectedVersion?: number }).expectedVersion;
      const merged: Record<string, unknown> = { ...pendingItem.payload, ...payload };
      if (earlier !== undefined) merged.expectedVersion = earlier;
      const updated: SyncQueueItem = {
        ...pendingItem,
        payload: merged,
        timestamp: Date.now(),
      };
      await db.put("syncQueue", updated);
      return updated;
    }
  }

  // Create new queue item
  const newItem: SyncQueueItem = {
    id: uuidv4(),
    operation,
    designId,
    timestamp: Date.now(),
    payload,
    retryCount: 0,
    lastError: null,
    status: "pending",
  };

  await db.put("syncQueue", newItem);
  return newItem;
}

// Get all pending sync items (oldest first)
export async function getPendingSyncItems(): Promise<SyncQueueItem[]> {
  const db = await getDB();
  const items = await db.getAllFromIndex("syncQueue", "by-status", "pending");
  // Sort by timestamp (oldest first)
  return items.sort((a, b) => a.timestamp - b.timestamp);
}

// Get all failed sync items
export async function getFailedSyncItems(): Promise<SyncQueueItem[]> {
  const db = await getDB();
  return db.getAllFromIndex("syncQueue", "by-status", "failed");
}

// Get sync items for a specific design
export async function getSyncItemsForDesign(designId: string): Promise<SyncQueueItem[]> {
  const db = await getDB();
  return db.getAllFromIndex("syncQueue", "by-designId", designId);
}

// Mark an item as processing
export async function markItemProcessing(itemId: string): Promise<SyncQueueItem | null> {
  const db = await getDB();
  const item = await db.get("syncQueue", itemId);
  if (!item) return null;

  const updated: SyncQueueItem = {
    ...item,
    status: "processing",
  };

  await db.put("syncQueue", updated);
  return updated;
}

/** The server refused this item; it waits for the conflict dialog. */
export async function markItemConflict(itemId: string): Promise<SyncQueueItem | null> {
  const db = await getDB();
  const item = await db.get("syncQueue", itemId);
  if (!item) return null;

  const updated: SyncQueueItem = { ...item, status: "conflict" };
  await db.put("syncQueue", updated);
  return updated;
}

/** Remove every queued update for a design: its conflict has been resolved. */
export async function removeQueuedUpdates(designId: string): Promise<number> {
  const db = await getDB();
  const items = await db.getAllFromIndex("syncQueue", "by-designId", designId);
  let removed = 0;
  for (const item of items) {
    if (item.operation === "update" && item.status !== "processing") {
      await db.delete("syncQueue", item.id);
      removed++;
    }
  }
  return removed;
}

// Mark an item as completed (remove from queue)
export async function removeFromSyncQueue(itemId: string): Promise<boolean> {
  const db = await getDB();
  const item = await db.get("syncQueue", itemId);
  if (!item) return false;

  await db.delete("syncQueue", itemId);
  return true;
}

// Mark an item as failed with error
export async function markItemFailed(itemId: string, error: string): Promise<SyncQueueItem | null> {
  const db = await getDB();
  const item = await db.get("syncQueue", itemId);
  if (!item) return null;

  const newRetryCount = item.retryCount + 1;
  const updated: SyncQueueItem = {
    ...item,
    retryCount: newRetryCount,
    lastError: error,
    status: newRetryCount >= MAX_RETRIES ? "failed" : "pending",
  };

  await db.put("syncQueue", updated);
  return updated;
}

// Retry a failed item
export async function retryFailedItem(itemId: string): Promise<SyncQueueItem | null> {
  const db = await getDB();
  const item = await db.get("syncQueue", itemId);
  if (!item) return null;

  const updated: SyncQueueItem = {
    ...item,
    status: "pending",
    retryCount: 0,
    lastError: null,
    timestamp: Date.now(), // Put at end of queue
  };

  await db.put("syncQueue", updated);
  return updated;
}

// Get the next pending item to process
export async function getNextPendingItem(): Promise<SyncQueueItem | null> {
  const pending = await getPendingSyncItems();
  return pending[0] || null;
}

// Get queue statistics
export async function getQueueStats(): Promise<{
  pending: number;
  processing: number;
  failed: number;
  conflict: number;
  total: number;
}> {
  const db = await getDB();
  const all = await db.getAll("syncQueue");

  const stats = {
    pending: 0,
    processing: 0,
    failed: 0,
    conflict: 0,
    total: all.length,
  };

  for (const item of all) {
    if (item.status === "pending") stats.pending++;
    else if (item.status === "processing") stats.processing++;
    else if (item.status === "failed") stats.failed++;
    else if (item.status === "conflict") stats.conflict++;
  }

  return stats;
}

// Clear all completed/failed items for a design
export async function clearSyncHistoryForDesign(designId: string): Promise<number> {
  const db = await getDB();
  const items = await db.getAllFromIndex("syncQueue", "by-designId", designId);

  let cleared = 0;
  for (const item of items) {
    if (item.status === "failed") {
      await db.delete("syncQueue", item.id);
      cleared++;
    }
  }

  return cleared;
}

/**
 * Drop the queued updates for a design that has just been saved to the
 * server from the live editor. That save carries everything the queued
 * snapshots do and more; replaying one afterwards would put an older
 * picture back over it. An item being processed right now is left alone:
 * its replay is version-checked and is refused if this save landed first.
 *
 * `only`: the items whose content the save carries (the editor queued or
 * opened them). An item queued in an earlier visit and never opened is NOT
 * in the save, and deleting it lost those edits; it is left to replay, and
 * becomes a conflict if this save has moved the server on.
 */
export async function discardQueuedUpdates(
  designId: string,
  only?: ReadonlySet<string>
): Promise<number> {
  const db = await getDB();
  const items = await db.getAllFromIndex("syncQueue", "by-designId", designId);

  let discarded = 0;
  for (const item of items) {
    if (only && !only.has(item.id)) continue;
    if (item.operation !== "update") continue;
    if (item.status === "pending" || item.status === "failed") {
      await db.delete("syncQueue", item.id);
      discarded++;
    } else if (item.status === "processing") {
      // Being replayed right now, so it cannot be deleted under the replay.
      // The save that called this carries it, and landed first, so the
      // replay will be refused as out of date: it was then reported as a
      // conflict the person had to resolve, for edits already saved.
      supersededItems.add(item.id);
    }
  }
  return discarded;
}

/** Queue items mid-replay that a save from this tab has since carried. */
const supersededItems = new Set<string>();

/** This item is being replayed, and the editor has since saved what it holds. */
export function markSuperseded(id: string): void {
  supersededItems.add(id);
}

export function isSupersededItem(id: string): boolean {
  return supersededItems.has(id);
}

// Clear all failed items
export async function clearAllFailedItems(): Promise<number> {
  const db = await getDB();
  const failed = await db.getAllFromIndex("syncQueue", "by-status", "failed");

  for (const item of failed) {
    await db.delete("syncQueue", item.id);
  }

  return failed.length;
}

// Check if there are any pending syncs
export async function hasPendingSyncs(): Promise<boolean> {
  const stats = await getQueueStats();
  return stats.pending > 0 || stats.processing > 0;
}

// Get count of items needing attention (pending + failed)
export async function getPendingCount(): Promise<number> {
  const stats = await getQueueStats();
  return stats.pending + stats.processing;
}
