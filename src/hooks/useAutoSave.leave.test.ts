import { describe, expect, it, vi, beforeEach } from "vitest";

// The saves useAutoSave sends after the editor has closed, run for real
// (the hook, leave-save.ts, the offline queue and its replay) against a fake
// server that checks versions as PUT /api/designs/[id] does. Both cases came
// up as conflicts for the person's own edits before.

// ---- minimal fake React: one component, rendered once, mounted, unmounted ----
const H = vi.hoisted(() => ({ refs: [] as { current: unknown }[], idx: 0, pending: [] as (() => void | (() => void))[], cleanups: [] as (() => void)[] }));
vi.mock("react", () => {
  const api = {
    useRef: (init: unknown) => {
      const i = H.idx++;
      if (!H.refs[i]) H.refs[i] = { current: init };
      return H.refs[i];
    },
    useCallback: (fn: unknown) => fn,
    useMemo: (fn: () => unknown) => fn(),
    useEffect: (fn: () => void | (() => void)) => { H.pending.push(fn); },
    useLayoutEffect: (fn: () => void | (() => void)) => { H.pending.push(fn); },
    useState: (v: unknown) => [v, () => {}],
    useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
    useDebugValue: () => {},
  };
  return { ...api, default: api };
});
// The store is created through zustand's own vanilla core, untyped here.
/* eslint-disable @typescript-eslint/no-explicit-any */
vi.mock("zustand", async () => {
  const { createStore } = await import("zustand/vanilla");
  const make = (init: any) => {
    const api = createStore(init);
    const hook: any = (sel?: (s: unknown) => unknown) => (sel ? sel(api.getState()) : api.getState());
    Object.assign(hook, api);
    return hook;
  };
  return { create: (init?: any) => (init ? make(init) : make) };
});
/* eslint-enable @typescript-eslint/no-explicit-any */
vi.mock("@/components/SessionExpiredModal", () => ({
  triggerSessionExpired: () => false,
  SESSION_RESTORED_EVENT: "mm:session-restored",
}));

// ---- in-memory IndexedDB, as replay.test.ts does ----
type Row = Record<string, unknown> & { id: string };
const stores: Record<string, Map<string, Row>> = { designs: new Map(), syncQueue: new Map(), metadata: new Map() };
const indexField: Record<string, string> = { "by-designId": "designId", "by-status": "status", "by-serverId": "serverId", "by-syncStatus": "syncStatus" };
const fakeDb = {
  get: async (s: string, k: string) => stores[s].get(k),
  put: async (s: string, v: Row) => { stores[s].set(v.id ?? (v as { key?: string }).key, v); },
  delete: async (s: string, k: string) => { stores[s].delete(k); },
  getAll: async (s: string) => [...stores[s].values()],
  getAllFromIndex: async (s: string, idx: string, val: unknown) => [...stores[s].values()].filter((v) => v[indexField[idx]] === val),
};
vi.mock("@/lib/offline/db", () => ({
  getDB: async () => fakeDb, initDB: async () => fakeDb, closeDB: () => {}, clearAllData: async () => {},
  getMetadata: async () => null, setMetadata: async () => {}, deleteMetadata: async () => {},
  isIndexedDBAvailable: () => true,
}));

import { useAutoSave } from "@/hooks/useAutoSave";
import { useEditorStore } from "@/lib/store";
import { noteServerVersion, knownServerVersion } from "@/lib/offline/queued-edits";
import { hurryLeaveSave, pendingLeaveSave } from "@/lib/leave-save";

let serverVersion = 5;
const puts: { expectedVersion?: number; status: number }[] = [];
let holdManualResponse: Promise<void> = Promise.resolve();
// Scripted answers for the next PUTs: "500" fails it; "slow" lands it but holds the answer.
const script: string[] = [];
let releaseSlow: () => void = () => {};

beforeEach(() => {
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
  globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (!init || !init.method || init.method === "GET") {
      return new Response(JSON.stringify({ id: "A", version: serverVersion }), { status: 200 });
    }
    const body = JSON.parse(String(init.body));
    const step = body.__manual ? undefined : script.shift();
    if (step === "500") { puts.push({ expectedVersion: body.expectedVersion, status: 500 }); return new Response("boom", { status: 500 }); }
    if (typeof body.expectedVersion === "number" && body.expectedVersion !== serverVersion) {
      puts.push({ expectedVersion: body.expectedVersion, status: 409 });
      return new Response("{}", { status: 409 });
    }
    serverVersion++;
    const v = serverVersion;
    puts.push({ expectedVersion: body.expectedVersion, status: 200 });
    if (body.__manual) await holdManualResponse; // the response is still on its way
    if (step === "slow") await new Promise<void>((r) => { releaseSlow = r; });
    return new Response(JSON.stringify({ id: "A", version: v }), { status: 200 });
  }) as typeof fetch;
});

function mount() {
  H.idx = 0; H.pending = []; H.refs = []; H.cleanups = [];
  // Run under the fake React above, outside any component.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  useAutoSave();
  for (const fn of H.pending) { const c = fn(); if (typeof c === "function") H.cleanups.push(c); }
}
function unmount() { for (const c of H.cleanups) c(); }
const flush = () => new Promise((r) => setTimeout(r, 50));

describe("Save pressed, then Home, before the Save's answer comes back", () => {
  it("the save sent on leaving lands after it, not as a conflict", async () => {
    serverVersion = 5;
    const st = useEditorStore.getState();
    st.initializeGrid(4, 4);
    useEditorStore.setState({ designId: "A", designName: "A", isDirty: true });
    noteServerVersion("A", 5); // opened at 5

    mount();

    // Header.handleSave: a PUT with no expectedVersion. It lands (server -> 6)
    // but its answer has not arrived when the person clicks Home.
    let release!: () => void;
    holdManualResponse = new Promise<void>((r) => { release = r; });
    const manual = fetch("/api/designs/A", { method: "PUT", body: JSON.stringify({ __manual: true, pixelData: "x" }) })
      .then((r) => r.json()).then((d) => noteServerVersion("A", d.version));
    await flush();
    expect(serverVersion).toBe(6);

    unmount(); // Home: still dirty, so the leave-save goes, made "on" version 5
    await flush();
    release();
    await manual;
    // The highest version seen, though the Save's answer (6) came in last.
    expect(knownServerVersion("A")).toBe(7);

    // Give the queue's replay (GET, compare, mark conflict) time to run.
    await new Promise((r) => setTimeout(r, 1500));

    expect(puts).toEqual([
      { expectedVersion: undefined, status: 200 }, // the Save button
      { expectedVersion: undefined, status: 200 }, // the save sent on leaving
    ]);
    expect(serverVersion).toBe(7);
    expect([...stores.syncQueue.values()]).toEqual([]);
    expect([...stores.designs.values()].some((d) => d.syncStatus === "conflict")).toBe(false);
    expect(pendingLeaveSave("A")).toBeNull();
  }, 20_000);
});

describe("reopening while a leave-save retry is on its way", () => {
  it("sends it once, and opening the design waits for that one", async () => {
    stores.designs.clear(); stores.syncQueue.clear(); puts.length = 0;
    serverVersion = 10;
    useEditorStore.getState().initializeGrid(4, 4);
    useEditorStore.setState({ designId: "B", designName: "B", isDirty: true });
    noteServerVersion("B", 10);
    mount();

    script.push("500", "slow"); // first send fails; the retry lands but its answer is slow
    unmount();
    await new Promise((r) => setTimeout(r, 1200)); // the 1s retry has fired and is in flight
    expect(puts).toEqual([{ expectedVersion: undefined, status: 500 }, { expectedVersion: undefined, status: 200 }]);

    // The design is opened again: Editor's load effect hurries the leave-save.
    const pending = pendingLeaveSave("B");
    expect(pending).not.toBeNull();
    hurryLeaveSave("B");
    await flush();
    releaseSlow();
    await new Promise((r) => setTimeout(r, 1500));

    expect(puts.length).toBe(2); // the retry on its way is not sent again
    expect(serverVersion).toBe(11);
    expect([...stores.syncQueue.values()]).toEqual([]);
    expect(pendingLeaveSave("B")).toBeNull();
    let settled = false;
    void pending!.then(() => { settled = true; });
    await flush();
    expect(settled).toBe(true);
  }, 20_000);
});
