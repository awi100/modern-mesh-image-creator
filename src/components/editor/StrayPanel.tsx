"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { useEditorStore } from "@/lib/store";
import { compositeLayers } from "@/lib/color-utils";
import { applyStrayChanges, findLayerStrays, type StrayLevel } from "@/lib/stray-stitches";
import { useToast } from "@/components/Toast";
import { StrayChoice } from "@/components/StrayChoice";

/** Finds stray stitches in the open design, rings them, and folds them in as one undo step. */
export function useStrayTidy() {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<StrayLevel>("light");
  const layers = useEditorStore((s) => s.layers);
  const gridWidth = useEditorStore((s) => s.gridWidth);
  const gridHeight = useEditorStore((s) => s.gridHeight);
  const selection = useEditorStore((s) => s.selection);

  const strays = useMemo(
    () => (open ? findLayerStrays(layers, compositeLayers(layers, gridWidth, gridHeight), level, selection) : null),
    [open, layers, gridWidth, gridHeight, level, selection],
  );

  const apply = useCallback(() => {
    if (!strays?.length) return;
    const st = useEditorStore.getState();
    st.saveToHistory();
    useEditorStore.setState({ layers: applyStrayChanges(st.layers, strays), isDirty: true });
    setOpen(false);
    showToast(`Tidied ${strays.length} stray stitch${strays.length === 1 ? "" : "es"}. Undo brings them back.`, "success");
  }, [strays, showToast]);

  // Zoomed in, most of the rings are off the screen: go to the next one that
  // isn't beside the last.
  const shown = useRef(-1);
  const showNext = useCallback(() => {
    if (!strays?.length) return;
    const last = strays[shown.current];
    const far = last
      ? strays.findIndex((s, i) => i > shown.current && Math.max(Math.abs(s.x - last.x), Math.abs(s.y - last.y)) > 8)
      : 0;
    shown.current = Math.max(0, far);
    const { x, y } = strays[shown.current];
    const st = useEditorStore.getState();
    const cell = 20 * st.zoom;
    st.setPan((st.gridWidth / 2 - x - 0.5) * cell, (st.gridHeight / 2 - y - 0.5) * cell);
  }, [strays]);

  return {
    open,
    showNext,
    strays,
    level,
    setLevel,
    inSelection: !!selection,
    apply,
    toggle: useCallback(() => setOpen((now) => !now), []),
    close: useCallback(() => setOpen(false), []),
  };
}

const LEVELS: [StrayLevel, string][] = [
  ["light", "Light"],
  ["strong", "Strong"],
];

export function StrayPanel({ tidy }: { tidy: ReturnType<typeof useStrayTidy> }) {
  const { open, strays, close } = tidy;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);
  if (!open || !strays) return null;

  return (
    <section
      aria-label="Stray stitches"
      className="absolute bottom-5 left-3 right-5 z-20 rounded-xl border border-slate-200 bg-white/95 p-3 dark:border-slate-700 dark:bg-slate-800/95 sm:right-auto sm:w-80"
    >
      <button
        type="button"
        onClick={close}
        aria-label="Close"
        className="absolute right-1 top-0.5 flex h-10 w-10 items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
      <StrayChoice level={tidy.level} onChange={tidy.setLevel} levels={LEVELS}>
        {strays.length ? (
          <>
            <span className="font-mono">{strays.length.toLocaleString("en-US")}</span> ringed in pink
            {tidy.inSelection ? ", inside your selection" : ""}. Each becomes the color around it, for fewer thread changes.
          </>
        ) : (
          `No stray stitches ${tidy.inSelection ? "in your selection" : "here"}.`
        )}
      </StrayChoice>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={tidy.showNext}
          disabled={!strays.length}
          className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700 md:min-h-9"
        >
          Show next
        </button>
        <button
          type="button"
          onClick={tidy.apply}
          disabled={!strays.length}
          className="min-h-10 flex-1 rounded-lg bg-rose-900 px-4 text-sm text-white hover:bg-rose-950 disabled:opacity-50 md:min-h-9"
        >
          Tidy {strays.length ? strays.length.toLocaleString("en-US") : ""} {strays.length === 1 ? "stitch" : "stitches"}
        </button>
      </div>
    </section>
  );
}
