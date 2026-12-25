import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "./store";
import { brushCells, mirroredCells, mirroredFill, mirrorFrame, paintCells, rectangleCells, type MirrorMode } from "./mirror-draw";
import type { PixelGrid } from "./color-utils";

const S = () => useEditorStore.getState();
const picture = (grid: PixelGrid) => grid.map((row) => row.map((c) => (c == null ? "." : c === "310" ? "X" : "o")).join(""));
const active = () => picture(S().layers[S().activeLayerIndex].grid);
const from = (rows: string[]): PixelGrid => rows.map((r) => [...r].map((c) => (c === "X" ? "310" : c === "o" ? "666" : null)));

const flipX = (rows: string[]) => rows.map((r) => [...r].reverse().join(""));
const flipY = (rows: string[]) => [...rows].reverse();
/** True when the picture is its own reflection the way the mode says. */
const symmetric = (rows: string[], mode: MirrorMode) =>
  (mode === "top-bottom" || flipX(rows).join() === rows.join()) && (mode === "left-right" || flipY(rows).join() === rows.join());

function open(width: number, height: number, mode: MirrorMode, grid?: string[]) {
  S().reset();
  S().initializeGrid(width, height, grid && from(grid));
  S().setMirrorMode(mode);
}

beforeEach(() => S().reset());

describe("reflections", () => {
  it("draws the middle stitch of an odd canvas once", () => {
    expect(mirroredCells([{ x: 2, y: 1 }], mirrorFrame("both", 5, 3, null), 5, 3)).toEqual([{ x: 2, y: 1 }]);
    expect(mirroredCells([{ x: 2, y: 0 }], mirrorFrame("both", 5, 3, null), 5, 3)).toHaveLength(2);
  });

  it("has no stitch on the line of an even canvas", () => {
    expect(mirroredCells([{ x: 1, y: 0 }], mirrorFrame("left-right", 4, 4, null), 4, 4)).toEqual([{ x: 1, y: 0 }, { x: 2, y: 0 }]);
  });

  it("copies nothing when off, and leaves out what is off the canvas", () => {
    expect(mirroredCells(brushCells(0, 0, 3), mirrorFrame("off", 4, 4, null), 4, 4)).toHaveLength(4);
  });
});

const tools: [string, () => void][] = [
  ["pencil", () => S().setPixel(1, 0, "310")],
  ["brush", () => S().setBrushPixels(1, 1, "310", 3)],
  ["rectangle", () => S().drawRectangle(3, 2, 0, 1, "310", true)],
  ["outlined rectangle", () => S().drawRectangle(0, 0, 3, 3, "310", false)],
  ["fill", () => S().fillArea(0, 0, "310")],
];

describe.each([["even", 8, 6], ["odd", 9, 7], ["mixed", 8, 7]])("%s canvas", (_name, w, h) => {
  describe.each(["left-right", "top-bottom", "both"] as const)("%s", (mode) => {
    it.each(tools)("%s is mirrored exactly", (_tool, draw) => {
      open(w, h, "off");
      draw();
      const plain = active();
      open(w, h, mode);
      draw();
      const drawn = active();
      expect(symmetric(drawn, mode)).toBe(true);
      // Exactly the plain drawing and its reflections: nothing more.
      const parts = [plain];
      if (mode !== "top-bottom") parts.push(flipX(plain));
      if (mode !== "left-right") parts.push(flipY(plain));
      if (mode === "both") parts.push(flipY(flipX(plain)));
      expect(drawn).toEqual(plain.map((r, y) => [...r].map((_, x) => (parts.some((p) => p[y][x] === "X") ? "X" : ".")).join("")));
    });

    it("the eraser takes out both sides", () => {
      open(w, h, mode, Array(h).fill("X".repeat(w)));
      S().setBrushPixels(1, 1, null, 3);
      expect(active()[0][0]).toBe(".");
      expect(symmetric(active(), mode)).toBe(true);
    });
  });
});

describe("fill", () => {
  it("fills the matching area on the other side, up to its own lines", () => {
    // The right-hand box is a stitch smaller: its lines stay.
    open(9, 4, "left-right", ["XXX...XXX", "X.X...X.X", "X.X...XXX", "XXX...XXX"]);
    S().fillArea(1, 1, "666");
    expect(active()).toEqual(["XXX...XXX", "XoX...XoX", "XoX...XXX", "XXX...XXX"]);
  });

  it("leaves the other side alone where it holds another color", () => {
    // Pressing the petal must not flood the bare canvas opposite it.
    open(6, 2, "left-right", ["XX....", "XX...."]);
    S().fillArea(0, 0, "666");
    expect(active()).toEqual(["oo....", "oo...."]);
  });

  it("fills an area that crosses the line once", () => {
    const grid = from(["X.X", "X.X"]);
    const frame = mirrorFrame("left-right", 3, 2, null);
    expect(picture(mirroredFill(grid, 1, 0, "666", frame))).toEqual(["XoX", "XoX"]);
    expect(mirroredFill(grid, 0, 0, "310", frame)).toBe(grid);
  });
});

describe("undo", () => {
  it("takes out a mirrored stroke, both sides, in one step", () => {
    open(8, 8, "both");
    // As PixelCanvas does: history once on pointer-down, then a stitch per move.
    S().saveToHistory();
    for (let x = 0; x < 3; x++) S().setPixel(x, 1, "310");
    expect(active().join("").match(/X/g)).toHaveLength(12);
    S().undo();
    expect(active().join("")).not.toContain("X");
    expect(S().canUndo()).toBe(false);
    S().redo();
    expect(active().join("").match(/X/g)).toHaveLength(12);
  });

  it.each([["fill", () => S().fillArea(0, 0, "310")], ["rectangle", () => S().drawRectangle(0, 0, 1, 1, "310", true)]])(
    "takes out a mirrored %s in one step",
    (_name, draw) => {
      open(6, 6, "both");
      draw();
      S().undo();
      expect(active().join("")).not.toContain("X");
      expect(S().canUndo()).toBe(false);
    },
  );
});

describe("locked layers", () => {
  it("changes nothing with any tool", () => {
    open(6, 6, "both");
    S().toggleLayerLock(S().activeLayerIndex);
    const before = S().layers;
    for (const [, draw] of tools) draw();
    expect(S().layers).toBe(before);
  });
});

describe("a selection", () => {
  const select = (w: number, h: number, inside: (x: number, y: number) => boolean) =>
    useEditorStore.setState({ selection: Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => inside(x, y))) });

  it("puts the line through its own middle", () => {
    open(10, 1, "left-right");
    select(10, 1, (x) => x >= 1 && x <= 4);
    S().setPixel(1, 0, "310");
    expect(active()).toEqual([".X..X....."]);
  });

  it("keeps copies on selected stitches", () => {
    open(6, 2, "left-right");
    select(6, 2, (x, y) => y === 0 || x < 3);
    S().setPixel(0, 0, "310");
    S().setPixel(0, 1, "310");
    expect(active()).toEqual(["X....X", "X....."]);
  });

  it("does not copy what is drawn outside it", () => {
    open(10, 1, "left-right");
    select(10, 1, (x) => x >= 1 && x <= 3);
    S().setPixel(8, 0, "310");
    expect(active()).toEqual(["........X."]);
  });

  it("empty is the same as none", () => {
    open(4, 1, "left-right");
    select(4, 1, () => false);
    S().setPixel(0, 0, "310");
    expect(active()).toEqual(["X..X"]);
  });
});

describe("the setting", () => {
  it("is off to start, does not mark the design changed, and is off again for the next design", () => {
    expect(S().mirrorMode).toBe("off");
    useEditorStore.setState({ isDirty: false });
    S().setMirrorMode("both");
    expect(S().isDirty).toBe(false);
    // A first save gives the design its id. It is still the same design.
    S().setDesignInfo({ designId: "a" });
    expect(S().mirrorMode).toBe("both");
    S().setDesignInfo({ designId: "b" }, true);
    expect(S().mirrorMode).toBe("off");
  });
});

it("copies only the rows it touches", () => {
  const grid = from(["..", "..", ".."]);
  const next = paintCells(grid, rectangleCells({ x: 0, y: 1 }, { x: 1, y: 1 }), "310");
  expect(next[0]).toBe(grid[0]);
  expect(next[1]).not.toBe(grid[1]);
  expect(picture(grid)).toEqual(["..", "..", ".."]);
});
