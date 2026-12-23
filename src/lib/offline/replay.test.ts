import { describe, expect, it, vi, beforeEach } from "vitest";

// The offline queue and its replay, run for real against an in-memory
// stand-in for IndexedDB and a fake server that refuses (409) a save made on
// an older version, as PUT /api/designs/[id] does.

type Row = Record<string, unknown> & { id: string };
const stores: Record<string, Map<string, Row>> = {
  designs: new Map(),
  syncQueue: new Map(),
  metadata: new Map(),
};
const indexField: Record<string, string> = {
  "by-designId": "designId",
  "by-status": "status",
  "by-serverId": "serverId",
  "by-syncStatus": "syncStatus",
};
const fakeDb = {
  get: async (s: string, k: string) => stores[s].get(k),
  put: async (s: string, v: Row) => {
    stores[s].set(v.id ?? (v as { key?: string }).key, v);
  },
  delete: async (s: string, k: string) => {
    stores[s].delete(k);
  },
  getAll: async (s: string) => [...stores[s].values()],
  getAllFromIndex: async (s: string, idx: string, val: unknown) =>
    [...stores[s].values()].filter((v) => v[indexField[idx]] === val),
};
vi.mock("./db", () => ({
  getDB: async () => fakeDb,
  getMetadata: async () => null,
  setMetadata: async () => {},
  isIndexedDBAvailable: () => true,
}));

import { addToSyncQueue, discardQueuedUpdates } from "./syncQueue";
import { processQueue } from "./syncManager";
import { knownServerVersion, noteServerVersion, claimQueueItem, ownedQueueItems } from "./queued-edits";

let serverVersion = 5;
// Runs between the replay's version check and its PUT, as another save would.
let beforePut: (() => Promise<void>) | null = null;

beforeEach(() => {
  vi.stubGlobal("navigator", { onLine: true });
  beforePut = null;
  globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (!init || !init.method || init.method === "GET") {
      return new Response(JSON.stringify({ version: serverVersion }), { status: 200 });
    }
    if (beforePut) {
      const run = beforePut;
      beforePut = null;
      await run();
    }
    const body = JSON.parse(String(init.body));
    if (typeof body.expectedVersion === "number" && body.expectedVersion !== serverVersion) {
      return new Response("{}", { status: 409 });
    }
    serverVersion++;
    return new Response(JSON.stringify({ version: serverVersion }), { status: 200 });
  }) as typeof fetch;
});

/** What useAutoSave's queueForSync does for an offline save. */
async function queueOfflineSave(localId: string, designId: string, pixelData: string) {
  const base = knownServerVersion(designId) ?? (stores.designs.get(localId)?.serverVersion as number);
  const item = await addToSyncQueue("update", localId, { pixelData, expectedVersion: base }, ownedQueueItems());
  claimQueueItem(item.id);
  return item;
}

describe("replaying offline edits", () => {
  it("a second offline spell after the first replayed is not a conflict", async () => {
    serverVersion = 5;
    stores.designs.set("L1", { id: "L1", serverId: "X1", serverVersion: 5, syncStatus: "synced" });
    noteServerVersion("X1", 5); // the editor opened X1 at version 5

    await queueOfflineSave("L1", "X1", "A");
    await processQueue();
    expect(serverVersion).toBe(6);
    // The editor holds those edits, so its next offline save is made on 6.
    expect(knownServerVersion("X1")).toBe(6);

    await queueOfflineSave("L1", "X1", "A+B");
    await processQueue();
    expect(serverVersion).toBe(7);
    expect([...stores.syncQueue.values()].filter((i) => i.designId === "L1")).toEqual([]);
    expect(stores.designs.get("L1")?.syncStatus).not.toBe("conflict");
  }, 20_000);

  it("an edit a later save from this tab carries is dropped, not reported as a conflict", async () => {
    serverVersion = 10;
    stores.designs.set("L2", { id: "L2", serverId: "X2", serverVersion: 10, syncStatus: "synced" });
    noteServerVersion("X2", 10);
    await queueOfflineSave("L2", "X2", "A");

    // While it is being replayed, the editor's own online save lands first
    // (it carries these edits) and clears what it holds from the queue.
    beforePut = async () => {
      serverVersion++;
      await discardQueuedUpdates("L2", ownedQueueItems());
    };
    await processQueue();

    expect([...stores.syncQueue.values()].filter((i) => i.designId === "L2")).toEqual([]);
    expect(stores.designs.get("L2")?.syncStatus).not.toBe("conflict");
  }, 20_000);

  it("an edit from elsewhere, made on an older version, is still a conflict", async () => {
    serverVersion = 20;
    stores.designs.set("L3", { id: "L3", serverId: "X3", serverVersion: 18, syncStatus: "synced" });
    // Not queued by this tab, so not claimed.
    await addToSyncQueue("update", "L3", { pixelData: "old", expectedVersion: 18 });
    await processQueue();

    const items = [...stores.syncQueue.values()].filter((i) => i.designId === "L3");
    expect(items.map((i) => i.status)).toEqual(["conflict"]);
    expect(stores.designs.get("L3")?.syncStatus).toBe("conflict");
    expect(serverVersion).toBe(20); // nothing written over the newer save
  }, 20_000);
});
