import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "./store";

// Undo/redo as the editor drives them: PixelCanvas calls saveToHistory()
// on pointer-down, BEFORE the stroke, and every store action does the same.

const s = () => useEditorStore.getState();
const row0 = () => s().layers[0].grid[0];

/** One stroke, the way PixelCanvas makes one. */
function stroke(x: number, color: string) {
  s().saveToHistory();
  s().setPixel(x, 0, color);
}

beforeEach(() => {
  s().initializeGrid(4, 4);
});

describe("undo and redo", () => {
  it("one undo takes back one stroke, not two", () => {
    stroke(0, "310");
    stroke(1, "321");
    s().undo();
    // Used to read [null, null, ...]: undo stepped past the tip.
    expect(row0()).toEqual(["310", null, null, null]);
    s().undo();
    expect(row0()).toEqual([null, null, null, null]);
    expect(s().canUndo()).toBe(false);
  });

  it("redo brings back every undone stroke, the newest included", () => {
    stroke(0, "310");
    stroke(1, "321");
    s().undo();
    s().undo();
    s().redo();
    expect(row0()).toEqual(["310", null, null, null]);
    s().redo();
    // Used to be unreachable: the newest stroke was never recorded.
    expect(row0()).toEqual(["310", "321", null, null]);
    expect(s().canRedo()).toBe(false);
  });

  it("a new stroke after undo discards what could have been redone", () => {
    stroke(0, "310");
    stroke(1, "321");
    s().undo();
    stroke(2, "699");
    expect(s().canRedo()).toBe(false);
    expect(row0()).toEqual(["310", null, "699", null]);
    s().undo();
    expect(row0()).toEqual(["310", null, null, null]);
  });

  it("has nothing to undo on a freshly loaded design", () => {
    expect(s().canUndo()).toBe(false);
    expect(s().canRedo()).toBe(false);
    s().undo();
    expect(row0()).toEqual([null, null, null, null]);
  });

  it("can undo as soon as a stroke lands, and not redo", () => {
    stroke(0, "310");
    expect(s().canUndo()).toBe(true);
    expect(s().canRedo()).toBe(false);
  });

  it("does not record an empty step for back-to-back saves", () => {
    s().saveToHistory();
    s().saveToHistory();
    s().setPixel(0, 0, "310");
    s().undo();
    expect(row0()).toEqual([null, null, null, null]);
    expect(s().canUndo()).toBe(false);
  });

  it("undoes a fill and a stroke one at a time", () => {
    s().fillArea(3, 3, "310"); // the store snapshots before filling
    stroke(0, "321");
    s().undo();
    expect(row0()).toEqual(["310", "310", "310", "310"]);
    s().undo();
    expect(row0()).toEqual([null, null, null, null]);
  });
});

describe("replaceLayersWithGrid (flatten, replace-mode import)", () => {
  it("is undoable and marked unsaved", () => {
    s().addLayer();
    stroke(0, "310");
    useEditorStore.setState({ isDirty: false });

    const flat = s().flattenLayers();
    s().replaceLayersWithGrid(flat);

    expect(s().layers).toHaveLength(1);
    expect(row0()).toEqual(["310", null, null, null]);
    // initializeGrid cleared both: never auto-saved, and Undo was gone.
    expect(s().isDirty).toBe(true);
    expect(s().canUndo()).toBe(true);

    s().undo();
    expect(s().layers).toHaveLength(2);
  });

  it("fits a wrongly sized grid to the canvas", () => {
    s().replaceLayersWithGrid([["310"]]);
    expect(s().layers[0].grid).toHaveLength(4);
    expect(row0()).toEqual(["310", null, null, null]);
  });
});

describe("size changes", () => {
  it("undo across a crop restores the size as well as the layers", () => {
    // What CanvasResize does: snapshot with the size, load, inject history.
    const pre = {
      layers: s().layers.map((l) => ({ ...l, grid: l.grid.map((r) => [...r]) })),
      activeLayerIndex: 0,
      timestamp: 0,
      gridWidth: 4,
      gridHeight: 4,
      widthInches: 4 / 18,
      heightInches: 4 / 18,
    };
    s().initializeGrid(2, 2);
    useEditorStore.setState({
      history: [pre, {
        layers: s().layers.map((l) => ({ ...l, grid: l.grid.map((r) => [...r]) })),
        activeLayerIndex: 0,
        timestamp: 1,
        gridWidth: 2,
        gridHeight: 2,
        widthInches: 2 / 18,
        heightInches: 2 / 18,
      }],
      historyIndex: 1,
      gridWidth: 2,
      gridHeight: 2,
    });

    stroke(1, "310");
    s().undo(); // the stroke
    expect(s().gridWidth).toBe(2);
    s().undo(); // the crop
    expect(s().gridWidth).toBe(4);
    expect(s().layers[0].grid).toHaveLength(4);
    s().redo();
    expect(s().gridWidth).toBe(2);
    s().redo();
    expect(s().layers[0].grid[0]).toEqual([null, "310"]);
  });
});

describe("the first edit after opening a design", () => {
  // The entry written when a design opens used to carry no size, so undoing
  // a whole-canvas rotate restored 4x2 layers on a 2x4 canvas, and saving
  // that composite dropped every stitch outside 2x4.
  it("undoing a whole-canvas rotate puts the size back with the layers", () => {
    // Opened with stitches in it, and rotated before anything else.
    s().initializeGrid(4, 2, [
      [null, null, null, "310"],
      ["321", null, null, null],
    ]);
    s().rotate90(true);
    expect([s().gridWidth, s().gridHeight]).toEqual([2, 4]);
    s().undo();
    expect([s().gridWidth, s().gridHeight]).toEqual([4, 2]);
    expect(s().layers[0].grid).toHaveLength(2);
    expect(s().layers[0].grid[0]).toHaveLength(4);
    expect(s().layers[0].grid[0][3]).toBe("310");
    expect(s().layers[0].grid[1][0]).toBe("321");
  });

  it("an entry with no recorded size restores the size of its own layers", () => {
    // Entries written before sizes were recorded, or by code that does not.
    s().initializeGrid(4, 2);
    const layers = s().layers.map((l) => ({ ...l, grid: l.grid.map((r) => [...r]) }));
    useEditorStore.setState({
      history: [{ layers, activeLayerIndex: 0, timestamp: 0 }],
      historyIndex: 0,
      historyTipLayers: s().layers,
    });
    s().rotate90(true);
    s().undo();
    expect([s().gridWidth, s().gridHeight]).toEqual([4, 2]);
  });
});

describe("hiding, locking, renaming or fading a layer", () => {
  // These are not edits and have no undo step of their own. They used to
  // make the live picture look ahead of the history tip, so Redo went dead
  // and the next Undo recorded the live state, discarding the redo steps.
  it("keeps Redo after an Undo", () => {
    stroke(0, "310");
    stroke(1, "321");
    s().undo();
    expect(s().canRedo()).toBe(true);
    s().toggleLayerLock(0);
    s().toggleLayerLock(0);
    s().toggleLayerVisibility(0);
    s().toggleLayerVisibility(0);
    s().renameLayer(0, "Background");
    s().setLayerOpacity(0, 0.5);
    expect(s().canRedo()).toBe(true);
    s().redo();
    expect(row0()).toEqual(["310", "321", null, null]);
  });

  it("the next Undo still takes back one stroke", () => {
    stroke(0, "310");
    stroke(1, "321");
    s().undo();
    s().toggleLayerLock(0);
    s().undo();
    expect(row0()).toEqual([null, null, null, null]);
  });

  it("a layer hidden after a stroke stays hidden when the stroke is undone", () => {
    // Every history entry is a full copy of the layers; stepping to one put
    // back the visibility it was recorded with, so the hidden layer came back.
    s().addLayer();
    s().setActiveLayer(0);
    stroke(0, "310");
    s().toggleLayerVisibility(1);
    s().undo();
    expect(row0()).toEqual([null, null, null, null]);
    expect(s().layers[1].visible).toBe(false);
    s().redo();
    expect(row0()).toEqual(["310", null, null, null]);
    expect(s().layers[1].visible).toBe(false);
  });

  it("a lock set between Undo and Redo survives the Redo", () => {
    stroke(0, "310");
    s().undo();
    s().toggleLayerLock(0);
    s().redo();
    expect(row0()).toEqual(["310", null, null, null]);
    expect(s().layers[0].locked).toBe(true);
  });

  it("keeps the current name and opacity through Undo", () => {
    stroke(0, "310");
    s().renameLayer(0, "Background");
    s().setLayerOpacity(0, 0.4);
    s().undo();
    expect(s().layers[0]).toMatchObject({ name: "Background", opacity: 0.4 });
  });

  it("a deleted layer comes back with the settings it had", () => {
    s().addLayer();
    s().toggleLayerVisibility(1);
    s().deleteLayer(1);
    expect(s().layers).toHaveLength(1);
    s().undo();
    expect(s().layers).toHaveLength(2);
    expect(s().layers[1].visible).toBe(false);
  });

  it("the history tip stays a copy of the live picture after Undo", () => {
    stroke(0, "310");
    s().toggleLayerLock(0);
    s().undo();
    const { history, historyIndex, layers } = s();
    expect(history[historyIndex].layers[0].locked).toBe(layers[0].locked);
  });

  it("a layer hidden before a stroke stays hidden when the stroke is undone", () => {
    s().addLayer();
    s().setActiveLayer(0);
    stroke(0, "310");
    s().undo();
    s().toggleLayerVisibility(1);
    stroke(1, "321");
    s().undo();
    expect(s().layers[1].visible).toBe(false);
  });
});

describe("replacing a color", () => {
  const layerRow = (i: number) => s().layers[i].grid[0];

  beforeEach(() => {
    stroke(0, "321");
    s().addLayer();
    // The new layer is the active one, and has none of the color.
    expect(s().activeLayerIndex).toBe(1);
  });

  it("finds it on whichever layer it is, and one undo puts it back", () => {
    s().replaceAllColor("321", "815");
    expect(layerRow(0)[0]).toBe("815");
    s().undo();
    expect(layerRow(0)[0]).toBe("321");
  });

  it("leaves hidden and locked layers alone", () => {
    const [bottom] = s().layers;
    s().toggleLayerVisibility(0);
    s().replaceAllColor("321", "815");
    expect(layerRow(0)[0]).toBe("321");
    s().toggleLayerVisibility(0);
    s().toggleLayerLock(0);
    s().replaceAllColor("321", "815");
    expect(s().layers[0].grid).toEqual(bottom.grid);
  });

  it("adds no undo step when there is nothing to replace", () => {
    const before = s().historyIndex;
    s().replaceAllColor("666", "815");
    expect(s().historyIndex).toBe(before);
  });
});
