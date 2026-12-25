import { beforeEach, describe, expect, it, vi } from "vitest";

// A new design that could not be sent on leaving, through the real queue and
// replay, against a fake server that knows designs by the id they were sent
// with, as POST /api/designs does.

type Row = Record<string, unknown> & { id: string };
const stores: Record<string, Map<string, Row>> = { designs: new Map(), syncQueue: new Map(), metadata: new Map() };
const indexField: Record<string, string> = { "by-designId": "designId", "by-status": "status", "by-serverId": "serverId" };
const fakeDb = {
  get: async (s: string, k: string) => stores[s].get(k),
  put: async (s: string, v: Row) => { stores[s].set(v.id, v); },
  delete: async (s: string, k: string) => { stores[s].delete(k); },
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

import { dropQueuedNewDesign, queueNewDesign, sendQueuedNewDesigns } from "./new-designs";

const server = new Map<string, { version: number; pixelData: string }>();
const body = (id: string, pixelData: string) => ({
  id, pixelData, name: "One", folderId: null, isDraft: true,
  widthInches: 4, heightInches: 4, meshCount: 18, previewImageUrl: "",
});

beforeEach(() => {
  for (const s of Object.values(stores)) s.clear();
  server.clear();
  vi.stubGlobal("navigator", { onLine: true });
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const sent = init?.body ? JSON.parse(String(init.body)) : null;
    const id = sent && init?.method === "POST" ? sent.id : String(url).split("/").pop()!;
    const row = server.get(id);
    if (init?.method === "POST") {
      if (row) return Response.json({ id, version: row.version, alreadyExists: true });
      server.set(id, { version: 1, pixelData: sent.pixelData });
      return Response.json({ id, version: 1 });
    }
    if (init?.method === "PUT") {
      if (sent.expectedVersion !== row!.version) return new Response("{}", { status: 409 });
      server.set(id, { version: row!.version + 1, pixelData: sent.pixelData });
    }
    return Response.json({ id, version: server.get(id)!.version });
  }) as typeof fetch;
});

describe("a new design waiting to be sent", () => {
  it("waits while offline, then is created once", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    await queueNewDesign(body("a", "AAAA"));
    await queueNewDesign(body("a", "BBBB")); // left again with more drawn
    await sendQueuedNewDesigns();
    expect(server.size).toBe(0);
    vi.stubGlobal("navigator", { onLine: true });
    await Promise.all([sendQueuedNewDesigns(), sendQueuedNewDesigns()]);
    await sendQueuedNewDesigns();
    expect([...server]).toEqual([["a", { version: 1, pixelData: "BBBB" }]]);
    expect(stores.syncQueue.size).toBe(0);
  });

  it("updates the design an earlier send created, when its answer was lost", async () => {
    server.set("a", { version: 1, pixelData: "AAAA" });
    await queueNewDesign(body("a", "BBBB"));
    await sendQueuedNewDesigns();
    expect([...server]).toEqual([["a", { version: 2, pixelData: "BBBB" }]]);
  });

  it("never writes over later work", async () => {
    server.set("a", { version: 3, pixelData: "CCCC" });
    await queueNewDesign(body("a", "BBBB"));
    vi.useFakeTimers(); // the replay waits a second after a conflict
    const sending = sendQueuedNewDesigns();
    await vi.runAllTimersAsync();
    await sending;
    vi.useRealTimers();
    expect(server.get("a")).toEqual({ version: 3, pixelData: "CCCC" });
    expect([...stores.designs.values()][0].syncStatus).toBe("conflict");
  });

  it("is dropped once the editor has saved it", async () => {
    await queueNewDesign(body("a", "AAAA"));
    await dropQueuedNewDesign("a");
    expect(stores.syncQueue.size + stores.designs.size).toBe(0);
  });

  it("is sent again after being cut off halfway or running out of retries", async () => {
    await queueNewDesign(body("a", "AAAA"));
    await queueNewDesign(body("b", "BBBB"));
    const [x, y] = [...stores.syncQueue.values()];
    stores.syncQueue.set(x.id, { ...x, status: "processing" });
    stores.syncQueue.set(y.id, { ...y, status: "failed", retryCount: 5 });
    await sendQueuedNewDesigns();
    expect([...server.keys()].sort()).toEqual(["a", "b"]);
  });
});
