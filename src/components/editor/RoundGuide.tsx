"use client";

// The round-ornament guide: the true circle drawn on the canvas, every bare
// stitch under it marked, and one press to fill the rim. See
// src/lib/round-canvas.ts for why a stamped circle falls short.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useEditorStore } from "@/lib/store";
import { compositeLayers } from "@/lib/color-utils";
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
  const on = choice ?? detected;

  const composite = useMemo(
    () => (on || (choice === null && !detected) ? compositeLayers(layers, gridWidth, gridHeight) : null),
    [on, choice, detected, layers, gridWidth, gridHeight],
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
    const filled = fill.reduce((n, row) => n + row.filter((c) => c != null).length, 0);
    if (!filled) {
      showToast("Nothing is stitched yet to take the rim colour from.", "warning");
      return;
    }

    const target = rimFillTarget(st.layers);
    if (target < 0) {
      // Every visible layer is locked: put the rim on a layer of its own.
      if (!st.addLayerWithGrid("Rim fill", fill)) {
        showToast("There are already 10 layers. Merge or delete one, then fill the rim again.", "error");
        return;
      }
      showToast(`Filled ${filled} stitches at the rim, on a new layer "Rim fill".`, "success");
      return;
    }
    st.saveToHistory();
    const next = [...st.layers];
    const layer = next[target];
    next[target] = { ...layer, grid: layer.grid.map((row, y) => row.map((c, x) => fill[y]?.[x] ?? c)) };
    useEditorStore.setState({ layers: next, isDirty: true });
    showToast(`Filled ${filled} stitches at the rim, on ${layer.name}. Undo takes them out.`, "success");
  }, [showToast]);

  return {
    on,
    toggle: () => setChoice(!on),
    hide: () => setChoice(false),
    check,
    inches: Math.round((diameter / meshCount) * 10) / 10,
    fillRim,
  };
}

/** The status chip in the bottom-left corner of the canvas. */
export function RoundGuideStatus({ guide }: { guide: RoundGuideState }) {
  const { check } = guide;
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
              title="Fill every bare stitch the circle covers with the colour just inside it"
            >
              Fill rim
            </button>
          </>
        ) : (
          <span className="text-emerald-700 dark:text-emerald-400">Stitched all the way round</span>
        )}
        <button
          onClick={guide.hide}
          className="ml-auto text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-white"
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
