import { describe, expect, it } from "vitest";
import pako from "pako";
import type { SyncQueueItem } from "./db";
import { decodeQueuedEdit, newestQueuedBody, queuedEditToRestore } from "./queued-edits";
import { bytesToBase64 } from "../layer-persistence";

const grid = [
  ["310", null, null],
  [null, "321", null],
];
const pixelData = bytesToBase64(pako.deflate(JSON.stringify(grid)));

function body(extra: Record<string, unknown> = {}) {
  return {
    name: "Gingerbread",
    folderId: null,
    isDraft: false,
    widthInches: 3 / 18,
    heightInches: 2 / 18,
    meshCount: 18,
    gridWidth: 3,
    gridHeight: 2,
    pixelData,
    stitchType: "basketweave",
    bufferPercent: 0,
    ...extra,
  };
}

let n = 0;
function item(over: Partial<SyncQueueItem> & { payload?: object } = {}): SyncQueueItem {
  n++;
  return {
    id: `item-${n}`,
    operation: "update",
    designId: "local-1",
    timestamp: n,
    payload: body({ expectedVersion: 7 }),
    retryCount: 0,
    lastError: null,
    status: "pending",
    ...over,
  };
}

describe("queuedEditToRestore", () => {
  it("opens offline edits made on the version the server still has", () => {
    const waiting = item();
    expect(queuedEditToRestore([waiting], 7)).toBe(waiting);
  });

  it("does not open them once the server has moved on: that is a conflict", () => {
    expect(queuedEditToRestore([item()], 8)).toBeNull();
  });

  it("opens the newest of several", () => {
    const older = item({ status: "failed" });
    const newer = item();
    expect(queuedEditToRestore([newer, older], 7)).toBe(newer);
  });

  it("opens one already being sent: the replay carries the same edits", () => {
    const sending = item({ status: "processing" });
    expect(queuedEditToRestore([sending], 7)).toBe(sending);
  });

  it("leaves alone one in conflict, and anything not an update", () => {
    expect(queuedEditToRestore([item({ status: "conflict" })], 7)).toBeNull();
    expect(queuedEditToRestore([item({ operation: "delete" })], 7)).toBeNull();
  });

  it("does not open one with no version to compare, or no pixels", () => {
    expect(queuedEditToRestore([item({ payload: body() })], 7)).toBeNull();
    expect(queuedEditToRestore([item({ payload: { expectedVersion: 7 } })], 7)).toBeNull();
  });
});

describe("decodeQueuedEdit", () => {
  it("gives back the grid and settings that were saved", () => {
    const edit = decodeQueuedEdit(body({ layerData: bytesToBase64(new Uint8Array([1, 2])) }));
    expect(edit?.grid).toEqual(grid);
    expect(edit?.gridWidth).toBe(3);
    expect(edit?.stitchType).toBe("basketweave");
    // 0% is a setting, not a missing one.
    expect(edit?.bufferPercent).toBe(0);
    expect(edit?.layerBytes).toEqual(new Uint8Array([1, 2]));
  });

  it("refuses a grid that is not the size the save says", () => {
    expect(decodeQueuedEdit(body({ gridWidth: 4 }))).toBeNull();
  });

  it("refuses pixels it cannot read", () => {
    expect(decodeQueuedEdit(body({ pixelData: "not base64 deflate" }))).toBeNull();
  });
});

describe("newestQueuedBody", () => {
  it("is the newest save, without the version check that refused it", () => {
    const older = item({ payload: body({ name: "Old", expectedVersion: 7 }) });
    const newer = item({ payload: body({ name: "New", expectedVersion: 7, layerData: "AA==" }) });
    const sent = newestQueuedBody([newer, older]);
    expect(sent?.name).toBe("New");
    expect(sent).not.toHaveProperty("expectedVersion");
    // Everything the record lacks travels with it.
    expect(sent?.layerData).toBe("AA==");
    expect(sent?.bufferPercent).toBe(0);
    expect(sent?.gridWidth).toBe(3);
  });

  it("is null with nothing queued", () => {
    expect(newestQueuedBody([])).toBeNull();
  });
});
