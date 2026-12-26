"use client";

import React, { useState, useEffect, useMemo } from "react";

export interface DesignSummary {
  id: string;
  name: string;
  gridWidth: number;
  gridHeight: number;
  meshCount: number;
  isDraft: boolean;
  previewImageUrl?: string | null;
}

interface DesignPickerProps {
  /** The design open in the editor, which is never offered. */
  excludeId: string | null;
  /** The design being loaded, shown as "Adding...". */
  busyId: string | null;
  disabled?: boolean;
  onPick: (design: DesignSummary) => void;
}

/**
 * A searchable list of the other saved designs, for bringing one onto this
 * canvas as a layer.
 */
export default function DesignPicker({ excludeId, busyId, disabled, onPick }: DesignPickerProps) {
  const [designs, setDesigns] = useState<DesignSummary[] | null>(null);
  const [search, setSearch] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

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
    const others = designs.filter((d) => d.id !== excludeId);
    const q = search.trim().toLowerCase();
    if (!q) return others.slice(0, 60);
    return others.filter((d) => d.name.toLowerCase().includes(q)).slice(0, 60);
  }, [designs, excludeId, search]);

  return (
    <div className="space-y-3">
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Search designs" placeholder="Search designs..."
        className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
      />
      {designs === null ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">Loading designs...</p>
      ) : loadError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400 py-6 text-center">{loadError}</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
          {search.trim() ? "No designs match that search." : "No other designs yet."}
        </p>
      ) : (
        <ul className="space-y-1">
          {filtered.map((design) => (
            <li key={design.id}>
              <button
                onClick={() => onPick(design)}
                disabled={busyId !== null || disabled}
                className="w-full flex items-center gap-3 px-2 py-1.5 rounded-lg text-left bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span className="w-10 h-10 flex-shrink-0 rounded bg-white dark:bg-slate-900 overflow-hidden flex items-center justify-center">
                  {design.previewImageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={design.previewImageUrl}
                      alt=""
                      loading="lazy"
                      className="max-w-full max-h-full object-contain"
                      style={{ imageRendering: "pixelated" }}
                    />
                  ) : null}
                </span>
                <span className="flex-1 min-w-0 text-sm text-slate-900 dark:text-white truncate">
                  {design.name}
                  {design.isDraft && <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">(Draft)</span>}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 flex-shrink-0">
                  {busyId === design.id
                    ? "Adding..."
                    : `${design.meshCount}ct · ${design.gridWidth} × ${design.gridHeight}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
