import { describe, it, expect } from "vitest";
import type { Tool } from "./store";
import {
  isDragTool,
  armsPointerDrag,
  shouldContinueDrag,
  resolveFillColor,
} from "./editor-tools";

const ALL_TOOLS: Tool[] = [
  "pencil",
  "brush",
  "eraser",
  "fill",
  "rectangle",
  "select",
  "magicWand",
  "eyedropper",
  "move",
  "pan",
];

describe("isDragTool", () => {
  it("covers the tools that paint or drag while held", () => {
    expect(isDragTool("pencil")).toBe(true);
    expect(isDragTool("brush")).toBe(true);
    expect(isDragTool("eraser")).toBe(true);
    expect(isDragTool("rectangle")).toBe(true);
    // Drags out a marquee — paints nothing, but needs the anchor.
    expect(isDragTool("select")).toBe(true);
  });

  it("excludes every click-once tool", () => {
    expect(isDragTool("fill")).toBe(false);
    expect(isDragTool("eyedropper")).toBe(false);
    expect(isDragTool("magicWand")).toBe(false);
    expect(isDragTool("pan")).toBe(false);
  });

  it("classifies every tool in the union", () => {
    for (const tool of ALL_TOOLS) {
      expect(typeof isDragTool(tool), tool).toBe("boolean");
    }
  });
});

describe("armsPointerDrag", () => {
  // The bug: fill armed isDrawing and left an anchor behind. Any later
  // pointer-move with a drag tool then interpolated from that stale anchor.
  it("refuses to arm the drag state for click-once tools", () => {
    expect(armsPointerDrag("fill")).toBe(false);
    expect(armsPointerDrag("eyedropper")).toBe(false);
    expect(armsPointerDrag("magicWand")).toBe(false);
  });

  it("arms it for drag tools", () => {
    expect(armsPointerDrag("pencil")).toBe(true);
    expect(armsPointerDrag("eraser")).toBe(true);
    expect(armsPointerDrag("select")).toBe(true);
  });
});

describe("shouldContinueDrag", () => {
  it("does nothing when no drag is in progress", () => {
    for (const tool of ALL_TOOLS) {
      expect(shouldContinueDrag(tool, false), tool).toBe(false);
    }
  });

  // This is the exact failure: isDrawing left true by a select-drag or a shape
  // placement whose mouse-up returned early, then the eraser is chosen and the
  // pointer merely MOVES across the canvas with no button pressed.
  it("still refuses once the tool has changed to a click-once tool", () => {
    expect(shouldContinueDrag("fill", true)).toBe(false);
    expect(shouldContinueDrag("eyedropper", true)).toBe(false);
    expect(shouldContinueDrag("magicWand", true)).toBe(false);
  });

  it("continues for a drag tool mid-stroke", () => {
    expect(shouldContinueDrag("eraser", true)).toBe(true);
    expect(shouldContinueDrag("pencil", true)).toBe(true);
  });
});

describe("resolveFillColor", () => {
  it("fills with the selected colour", () => {
    expect(resolveFillColor("310")).toEqual({ color: "310", allowed: true });
  });

  // `currentColor?.dmcNumber || null` reached `fillArea`, where null means
  // erase — so a missing colour would have turned one fill click into a bulk
  // erase of the whole region.
  it("refuses to flood-erase when there is no colour to fill with", () => {
    expect(resolveFillColor(null)).toEqual({ color: null, allowed: false });
    expect(resolveFillColor(undefined)).toEqual({ color: null, allowed: false });
    expect(resolveFillColor("")).toEqual({ color: null, allowed: false });
  });
});
