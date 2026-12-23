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
