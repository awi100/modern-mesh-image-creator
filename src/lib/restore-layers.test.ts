import { describe, it, expect, beforeEach } from "vitest";
import { useEditorStore } from "./store";
import { checkSavedLayers, decodeSavedLayers, layerDataForSave } from "./layer-persistence";
import { restoreSavedLayers } from "./restore-layers";

const W = 6, H = 4;
const store = () => useEditorStore.getState();

/** What the editor saves, then what the design page hands back on reopen. */
function saveAndReopen() {
  const { layers, activeLayerIndex } = store();
  const flat = store().flattenLayers();
  const layerData = layerDataForSave(layers, activeLayerIndex);
  // The server stores the bytes and checks them against the flat grid.
  const check = checkSavedLayers(decodeSavedLayers(Buffer.from(layerData, "base64")), flat, W, H);
  if (!check.ok) throw new Error(check.reason);
  // Reopening: the editor loads the flat grid as one layer, then restores.
  store().initializeGrid(W, H, flat);
  expect(store().layers).toHaveLength(1);
  restoreSavedLayers(check.saved);
  return flat;
}

beforeEach(() => {
  store().initializeGrid(W, H);
  // A background, a motif overlapping it, and a hidden sketch.
  store().setPixel(0, 0, "310");
  store().setPixel(1, 0, "310");
  store().addLayer();
  store().renameLayer(1, "Motif");
  store().setPixel(1, 0, "666");
  store().addLayer();
  store().renameLayer(2, "Sketch");
  store().setPixel(5, 3, "BLANC");
  store().toggleLayerVisibility(2);
  store().setActiveLayer(1);
});

describe("reopening a design keeps its layers", () => {
  it("comes back with the same layers, names, visibility and active layer", () => {
    const before = store().layers.map((l) => ({ name: l.name, visible: l.visible, grid: l.grid }));
    const flat = saveAndReopen();
    expect(store().layers.map((l) => ({ name: l.name, visible: l.visible, grid: l.grid }))).toEqual(before);
    expect(store().activeLayerIndex).toBe(1);
    expect(store().flattenLayers()).toEqual(flat);
  });

  it("can still edit one layer without touching the others", () => {
    saveAndReopen();
    // Erasing the motif's stitch shows the background's 310 underneath again,
    // which a flattened design could never do.
    store().setPixel(1, 0, null);
    expect(store().flattenLayers()[0][1]).toBe("310");
  });

  it("undoing a whole-canvas rotate made first after reopening puts the size back", () => {
    saveAndReopen();
    store().rotate90(true);
    expect([store().gridWidth, store().gridHeight]).toEqual([H, W]);
    store().undo();
    expect([store().gridWidth, store().gridHeight]).toEqual([W, H]);
    expect(store().layers.every((l) => l.grid.length === H && l.grid[0].length === W)).toBe(true);
  });

  it("does not merge the layers on the first Undo after reopening", () => {
    saveAndReopen();
    store().setPixel(3, 2, "666");
    store().saveToHistory();
    store().undo();
    expect(store().layers.map((l) => l.name)).toEqual(["Layer 1", "Motif", "Sketch"]);
    expect(store().layers[1].grid[2][3]).toBeNull();
  });

  it("keeps a hidden layer hidden and out of the stitched design", () => {
    const flat = saveAndReopen();
    expect(store().layers[2]).toMatchObject({ name: "Sketch", visible: false });
    expect(store().layers[2].grid[3][5]).toBe("BLANC");
    expect(flat[3][5]).toBeNull();
  });
});
