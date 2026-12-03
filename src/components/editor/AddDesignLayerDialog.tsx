"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useEditorStore } from "@/lib/store";
import { placeGrid, nextLayerName, PlaceMode } from "@/lib/layer-import";
import { useToast } from "@/components/Toast";

interface DesignSummary {
  id: string;
  name: string;
  gridWidth: number;
  gridHeight: number;
  meshCount: number;
  isDraft: boolean;
}

interface AddDesignLayerDialogProps {
  onClose: () => void;
}

/**
 * Bring another design onto this canvas as a new layer.
 *
 * There was no way to combine two designs at all: the only import path
 * (`initializeGrid`) replaced the layer stack, so building one design out of
 * parts of another meant redrawing it by hand.
 */
export default function AddDesignLayerDialog({ onClose }: AddDesignLayerDialogProps) {
  const { designId, gridWidth, gridHeight, layers, addLayerWithGrid } = useEditorStore();
  const { showToast } = useToast();

  const [designs, setDesigns] = useState<DesignSummary[] | null>(null);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<PlaceMode>("fit");
  const [adding, setAdding] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const atLayerLimit = layers.length >= 10;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/designs");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        setDesigns(Array.isArray(data) ? data : []);
      } catch (err) {
        if (cancelled) return;
        console.error("Failed to load designs", err);
        setLoadError("Could not load your designs.");
        setDesigns([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    if (!designs) return [];
    // Never offer the design currently open: adding it to itself is a copy of
    // the canvas on top of the canvas.
    const others = designs.filter((d) => d.id !== designId);
    const q = search.trim().toLowerCase();
    if (!q) return others.slice(0, 60);
    return others.filter((d) => d.name.toLowerCase().includes(q)).slice(0, 60);
  }, [designs, designId, search]);

  const handleAdd = useCallback(
    async (design: DesignSummary) => {
      if (atLayerLimit) {
        showToast("This design already has the maximum of 10 layers.", "error");
        return;
      }
      setAdding(design.id);
      try {
        const res = await fetch(`/api/designs/${design.id}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const grid = data?.grid;
        if (!Array.isArray(grid) || grid.length === 0) {
          showToast(`"${design.name}" has no stitches to add.`, "error");
          return;
        }

        const placed = placeGrid(grid, gridWidth, gridHeight, mode);
        const name = nextLayerName(
          layers.map((l) => l.name),
          design.name
        );
        if (!addLayerWithGrid(name, placed)) {
          showToast("This design already has the maximum of 10 layers.", "error");
          return;
        }
        showToast(`Added "${design.name}" as a layer.`, "success");
        onClose();
      } catch (err) {
        console.error("Failed to add design as a layer", err);
        showToast("Could not load that design. Please try again.", "error");
      } finally {
        setAdding(null);
      }
    },
    [atLayerLimit, gridWidth, gridHeight, mode, layers, addLayerWithGrid, showToast, onClose]
  );

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-xl w-full max-w-lg max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Add a design as a layer
          </h2>
          <button
            onClick={onClose}
            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="px-6 py-3 space-y-3 border-b border-slate-200 dark:border-slate-700">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search designs..."
            className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
          />
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
              If it does not fit this {gridWidth} × {gridHeight} canvas
            </label>
            <div className="flex rounded-lg overflow-hidden border border-slate-300 dark:border-slate-600">
              {(
                [
                  ["fit", "Shrink to fit"],
                  ["center", "Keep size, crop"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  onClick={() => setMode(value)}
                  className={`flex-1 px-3 py-2 text-sm ${
                    mode === value
                      ? "bg-rose-900 text-white"
                      : "bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-2">
              A smaller design is never enlarged — it is centred at its own size.
            </p>
          </div>
          {atLayerLimit && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              This design already has the maximum of 10 layers. Merge or delete one first.
            </p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-3">
          {designs === null ? (
            <p className="text-sm text-slate-500 py-6 text-center">Loading designs...</p>
          ) : loadError ? (
            <p className="text-sm text-rose-500 py-6 text-center">{loadError}</p>
          ) : filtered.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              {search.trim() ? "No designs match that search." : "No other designs yet."}
            </p>
          ) : (
            <ul className="space-y-1">
              {filtered.map((design) => (
                <li key={design.id}>
                  <button
                    onClick={() => handleAdd(design)}
                    disabled={adding !== null || atLayerLimit}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span className="text-sm text-slate-900 dark:text-white truncate">
                      {design.name}
                    </span>
                    <span className="text-xs text-slate-500 flex-shrink-0">
                      {adding === design.id
                        ? "Adding..."
                        : `${design.gridWidth} × ${design.gridHeight}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-700">
          <button
            onClick={onClose}
            className="w-full py-2 px-4 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
