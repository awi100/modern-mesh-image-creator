import { describe, it, expect } from "vitest";
import { compositeLayers, type PixelGrid } from "./color-utils";
import {
  bytesToBase64,
  checkSavedLayers,
  decodeSavedLayers,
  encodeSavedLayers,
  mapSavedLayerCells,
  toSavedLayers,
} from "./layer-persistence";

const W = 4, H = 3;
const empty = (): PixelGrid => Array.from({ length: H }, () => Array(W).fill(null));
function withCells(cells: [number, number, string][]): PixelGrid {
  const g = empty();
  for (const [x, y, c] of cells) g[y][x] = c;
  return g;
}
const layer = (name: string, grid: PixelGrid, visible = true) => ({ id: name, name, grid, visible, opacity: 1, locked: false });

// A background, a motif on top that overlaps it, and a hidden sketch layer.
const bg = layer("Background", withCells([[0, 0, "310"], [1, 0, "310"], [2, 0, "310"]]));
const motif = layer("Motif", withCells([[1, 0, "666"], [3, 2, "666"]]));
const sketch = layer("Sketch", withCells([[0, 2, "BLANC"]]), false);
const stack = [bg, motif, sketch];
const flat = compositeLayers(stack, W, H);

describe("layer persistence", () => {
  it("round-trips a stack and restores it over the flat grid it was saved with", () => {
    const decoded = decodeSavedLayers(encodeSavedLayers(toSavedLayers(stack, 1)));
    const check = checkSavedLayers(decoded, flat, W, H);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.saved.layers.map((l) => l.name)).toEqual(["Background", "Motif", "Sketch"]);
    expect(check.saved.activeLayerIndex).toBe(1);
    // The overlap is kept apart: the background still has its 310 under the motif.
    expect(check.saved.layers[0].grid[0][1]).toBe("310");
    expect(check.saved.layers[1].grid[0][1]).toBe("666");
  });

  it("keeps a hidden layer's stitches without putting them in the design", () => {
    expect(flat[2][0]).toBeNull();
    const check = checkSavedLayers(toSavedLayers(stack, 0), flat, W, H);
    expect(check.ok && check.saved.layers[2]).toMatchObject({ name: "Sketch", visible: false });
    expect(check.ok && check.saved.layers[2].grid[2][0]).toBe("BLANC");
  });

  it("refuses layers that no longer match the saved design", () => {
    // Something wrote pixelData without the layers: a color swap, an old tab.
    const changed = flat.map((row) => row.map((c) => (c === "310" ? "3371" : c)));
    const check = checkSavedLayers(toSavedLayers(stack, 0), changed, W, H);
    expect(check).toMatchObject({ ok: false });
    expect(!check.ok && check.reason).toMatch(/differ/);
  });

  it("refuses a stack saved at another canvas size", () => {
    const bigger = Array.from({ length: H + 1 }, () => Array(W).fill(null));
    expect(checkSavedLayers(toSavedLayers(stack, 0), bigger, W, H + 1).ok).toBe(false);
    expect(checkSavedLayers(toSavedLayers(stack, 0), flat, W + 1, H).ok).toBe(false);
  });

  it("refuses anything malformed rather than guessing", () => {
    expect(checkSavedLayers(null, flat, W, H).ok).toBe(false);
    expect(checkSavedLayers(decodeSavedLayers(new Uint8Array([1, 2, 3])), flat, W, H).ok).toBe(false);
    expect(checkSavedLayers({ ...toSavedLayers(stack, 0), v: 2 }, flat, W, H).ok).toBe(false);
    expect(checkSavedLayers({ v: 1, activeLayerIndex: 0, layers: [] }, flat, W, H).ok).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => layer(`L${i}`, empty()));
    expect(checkSavedLayers(toSavedLayers(eleven, 0), empty(), W, H).ok).toBe(false);
    const ragged = toSavedLayers([layer("x", [[null], [null], [null]])], 0);
    expect(checkSavedLayers(ragged, empty(), W, H).ok).toBe(false);
  });

  it("clamps an out-of-range active layer instead of refusing the stack", () => {
    const check = checkSavedLayers({ ...toSavedLayers(stack, 0), activeLayerIndex: 9 }, flat, W, H);
    expect(check.ok && check.saved.activeLayerIndex).toBe(2);
  });

  it("maps a color swap through every layer, so the stack still matches", () => {
    const swap = (c: string | null) => (c === "310" ? "3371" : c);
    const swappedFlat = flat.map((row) => row.map(swap));
    const swapped = mapSavedLayerCells(toSavedLayers(stack, 0), swap);
    expect(checkSavedLayers(swapped, swappedFlat, W, H).ok).toBe(true);
  });

  it("base64-encodes past Safari's 65,536 argument limit", () => {
    const bytes = new Uint8Array(200_000).map((_, i) => (i * 7) % 256);
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });
});
