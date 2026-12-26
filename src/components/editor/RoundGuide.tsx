"use client";

// The round-ornament guide: the true circle drawn on the canvas, every bare
// stitch under it marked, and one press to fill the rim. See
// src/lib/round-canvas.ts for why a stamped circle falls short.
//
// The same guide for other finished pieces, a stocking or a key fob, once one
// is chosen (src/lib/canvas-shapes.ts). Only one of the two shows at a time.

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { useEditorStore } from "@/lib/store";
import { compositeLayers, type PixelGrid } from "@/lib/color-utils";
import { checkShape, edgeFill, getCanvasShape, shapeArea, type CanvasShapeId, type ShapeArea, type ShapeCheck } from "@/lib/canvas-shapes";
import { keepShape, readShape } from "@/lib/shape-memory";
import { useToast } from "@/components/Toast";
import {
  checkRound,
  looksRound,
  rimFill,
  rimFillTarget,
  roundDiameter,
  type RoundCheck,
} from "@/lib/round-canvas";

export interface RoundGuideState {
  on: boolean;
  toggle: () => void;
  hide: () => void;
  check: RoundCheck | null;
  /** The circle's diameter in inches, e.g. 4. */
  inches: number;
  fillRim: () => void;
  /** The other finished pieces: the one chosen, if any, and its check. */
  shape: (ShapeArea & ShapeCheck) | null;
  chooseShape: (id: CanvasShapeId | null) => void;
  fillEdge: () => void;
}

/** What to say after stitches were added at the edge of the piece. */
interface FillWords {
  /** "at the rim" */
  where: string;
  layerName: string;
  /** "fill the rim" */
  again: string;
}

/** Adds stitches to the design as one undo step, on the lowest layer that can take them. */
function addStitches(fill: PixelGrid, words: FillWords, showToast: ReturnType<typeof useToast>["showToast"]) {
  const st = useEditorStore.getState();
  const filled = fill.reduce((n, row) => n + row.filter((c) => c != null).length, 0);
  const stitches = `${filled} stitch${filled === 1 ? "" : "es"}`;
  const target = rimFillTarget(st.layers);
  if (target < 0) {
    // Every visible layer is locked: put them on a layer of their own.
    if (!st.addLayerWithGrid(words.layerName, fill)) {
      showToast(`There are already 10 layers. Merge or delete one, then ${words.again} again.`, "error");
      return;
    }
    showToast(`Filled ${stitches} ${words.where}, on a new layer "${words.layerName}".`, "success");
    return;
  }
  st.saveToHistory();
  const next = [...st.layers];
  const layer = next[target];
  next[target] = { ...layer, grid: layer.grid.map((row, y) => row.map((c, x) => fill[y]?.[x] ?? c)) };
  useEditorStore.setState({ layers: next, isDirty: true });
  showToast(`Filled ${stitches} ${words.where}, on ${layer.name}. Undo takes them out.`, "success");
}

/** The chosen shape, looked up for a design just opened and kept as it changes. */
function useKeptShape(): CanvasShapeId | null {
  const designId = useEditorStore((s) => s.designId);
  const canvasShape = useEditorStore((s) => s.canvasShape);
  const { showToast } = useToast();
  const warned = useRef(false);
  useEffect(() => {
    // A new design has no id until its first save, and is kept from then on.
    if (!designId) return;
    if (canvasShape === undefined) {
      useEditorStore.setState({ canvasShape: readShape(designId) });
    } else if (!keepShape(designId, canvasShape) && !warned.current) {
      warned.current = true;
      showToast("This browser can't keep the outline. You'll need to choose it again next time.", "warning");
    }
  }, [designId, canvasShape, showToast]);
  return canvasShape ?? null;
}

export function useRoundGuide(): RoundGuideState {
  const layers = useEditorStore((s) => s.layers);
  const gridWidth = useEditorStore((s) => s.gridWidth);
  const gridHeight = useEditorStore((s) => s.gridHeight);
  const meshCount = useEditorStore((s) => s.meshCount);
  const { showToast } = useToast();

  // null until someone presses the toggle; their choice then wins.
  const [choice, setChoice] = useState<boolean | null>(null);
  // Shown without asking once the design looks round, and kept on from then,
  // so erasing part of the rim does not make the warning about it disappear.
  const [detected, setDetected] = useState(false);
  const shapeId = useKeptShape();
  const on = !shapeId && (choice ?? detected);

  const composite = useMemo(
    () => (!shapeId && (on || (choice === null && !detected)) ? compositeLayers(layers, gridWidth, gridHeight) : null),
    [shapeId, on, choice, detected, layers, gridWidth, gridHeight],
  );

  useEffect(() => {
    if (choice === null && !detected && composite && looksRound(composite)) setDetected(true);
  }, [choice, detected, composite]);

  const diameter = roundDiameter(gridWidth, gridHeight);
  const check = useMemo(
    () => (on && composite ? checkRound(composite, diameter) : null),
    [on, composite, diameter],
  );

  const fillRim = useCallback(() => {
    const st = useEditorStore.getState();
    const flat = compositeLayers(st.layers, st.gridWidth, st.gridHeight);
    const { rimGaps } = checkRound(flat, roundDiameter(st.gridWidth, st.gridHeight));
    if (!rimGaps.length) return;
    const fill = rimFill(flat, rimGaps);
    if (fill.every((row) => row.every((c) => c == null))) {
      showToast("Nothing is stitched yet to take the rim color from.", "warning");
      return;
    }
    addStitches(fill, { where: "at the rim", layerName: "Rim fill", again: "fill the rim" }, showToast);
  }, [showToast]);

  // The outline is laid out once per shape and canvas size. The check follows
  // the stitches a moment behind, so it never holds up a stroke.
  const area = useMemo(
    () => (shapeId ? shapeArea(shapeId, gridWidth, gridHeight) : null),
    [shapeId, gridWidth, gridHeight],
  );
  const settled = useDeferredValue(layers);
  const shape = useMemo(
    () => area && { ...area, ...checkShape(compositeLayers(settled, gridWidth, gridHeight), area) },
    [area, settled, gridWidth, gridHeight],
  );

  const chooseShape = useCallback((id: CanvasShapeId | null) => {
    // Taking an outline off means no outline, not the round guide in its place.
    if (!id) setChoice(false);
    useEditorStore.setState({ canvasShape: id });
  }, []);

  const fillEdge = useCallback(() => {
    if (!area) return;
    const st = useEditorStore.getState();
    const flat = compositeLayers(st.layers, st.gridWidth, st.gridHeight);
    const { edgeGaps } = checkShape(flat, area);
    if (!edgeGaps.length) return;
    addStitches(edgeFill(flat, area, edgeGaps), { where: "at the edge", layerName: "Edge fill", again: "fill the edge" }, showToast);
  }, [area, showToast]);

  return {
    on,
    toggle: () => {
      setChoice(!on);
      if (shapeId) useEditorStore.setState({ canvasShape: null });
    },
    hide: () => setChoice(false),
    check,
    inches: Math.round((diameter / meshCount) * 10) / 10,
    fillRim,
    shape,
    chooseShape,
    fillEdge,
  };
}

/** The status chip in the bottom-left corner of the canvas. */
export function RoundGuideStatus({ guide }: { guide: RoundGuideState }) {
  const { check } = guide;
  if (guide.shape) return <ShapeStatus guide={guide} shape={guide.shape} />;
  if (!guide.on || !check) return null;
  const rim = check.rimGaps.length;
  const holes = check.holes.length;

  return (
    <div className="absolute bottom-5 left-3 z-20 max-w-[calc(100%-1.5rem)] bg-white/95 dark:bg-slate-800/95 backdrop-blur-sm rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs text-slate-700 dark:text-slate-200">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold text-slate-900 dark:text-white">{guide.inches}in round</span>
        {rim > 0 ? (
          <>
            <span>
              <span className="inline-block w-2.5 h-2.5 rounded-sm bg-pink-500 align-middle mr-1" />
              {rim} bare stitch{rim === 1 ? "" : "es"} at the rim
            </span>
            <button
              onClick={guide.fillRim}
              className="px-2 py-1 rounded-md bg-rose-900 text-white font-medium hover:bg-rose-950"
              title="Fill every bare stitch the circle covers with the color just inside it"
            >
              Fill rim
            </button>
          </>
        ) : (
          <span className="text-emerald-700 dark:text-emerald-400">Stitched all the way round</span>
        )}
        <button
          onClick={guide.hide}
          className="-my-2 -mr-2 ml-auto flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white md:h-8 md:w-8"
          title="Hide the round guide"
        >
          <X className="w-3.5 h-3.5" aria-label="Hide the round guide" />
        </button>
      </div>
      {holes > 0 && (
        <p className="mt-1 text-slate-500 dark:text-slate-400">
          <span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-500 align-middle mr-1" />
          {holes} bare square{holes === 1 ? "" : "s"} inside the design, left for you to decide
        </p>
      )}
    </div>
  );
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

function ShapeStatus({ guide, shape }: { guide: RoundGuideState; shape: ShapeCheck & ShapeArea }) {
  const meshCount = useEditorStore((s) => s.meshCount);
  const name = getCanvasShape(shape.id)!.name;
  const inches = (stitches: number) => Math.round((stitches / meshCount) * 10) / 10;
  const count = (n: number) => <span className="font-mono">{n.toLocaleString("en-US")}</span>;
  const gaps = shape.edgeGaps.length;
  const holes = shape.holes.length;

  return (
    <section
      aria-label={`Outline: ${name}`}
      className="absolute bottom-5 left-3 z-20 max-w-[calc(100%-2rem)] rounded-xl border border-slate-200 bg-white/95 py-1 pl-3 pr-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/95 dark:text-slate-200 sm:max-w-sm"
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1">
          <span className="font-semibold text-slate-900 dark:text-white">{name}</span>{" "}
          <span className="whitespace-nowrap font-mono">
            {inches(shape.width)}&quot; × {inches(shape.height)}&quot;
          </span>
        </p>
        {gaps > 0 && (
          <button
            type="button"
            onClick={guide.fillEdge}
            className="min-h-10 shrink-0 rounded-lg bg-rose-900 px-3 font-medium text-white hover:bg-rose-950 md:min-h-8"
          >
            Fill edge
          </button>
        )}
        <button
          type="button"
          onClick={() => guide.chooseShape(null)}
          aria-label="Remove the outline"
          title="Remove the outline"
          className="flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white md:h-8 md:w-8"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {gaps > 0 && (
        <p className="pb-1 pr-2">
          <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-pink-500 align-middle" />
          {count(gaps)} bare {plural(gaps, "stitch", "stitches")} at the edge
        </p>
      )}
      {holes > 0 && (
        <p className="pb-1 pr-2">
          <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-500 align-middle" />
          {count(holes)} bare {plural(holes, "stitch", "stitches")} inside, left for you to decide
        </p>
      )}
      {shape.unstitched > 0 ? (
        <p className="pb-1 pr-2">
          {count(shape.unstitched)} of {count(shape.footprintCount)} still to draw
        </p>
      ) : (
        !gaps && <p className="pb-1 pr-2 text-emerald-700 dark:text-emerald-400">Stitched to the edge all the way around</p>
      )}
    </section>
  );
}
