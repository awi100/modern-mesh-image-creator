"use client";

import React, { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { getDmcColorByNumber } from "@/lib/dmc-pearl-cotton";
import type { PixelGrid } from "@/lib/layer-import";
import { inches } from "@/lib/inches";
import { useEditorStore } from "@/lib/store";
import { TextColorPicker } from "./AddTextDialog";

// The pieces the lettering, monogram, motif and border panels share.

export const LABEL = "block text-sm text-slate-500 dark:text-slate-400 mb-2";
export const FIELD =
  "w-full px-3 py-2 min-h-10 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-800";

interface Option<T> {
  value: T;
  label: string;
  /** Read out in place of the label, when the label is only a number. */
  spoken?: string;
}

/** Pick one of a few. */
export function Choices<T extends string | number>({
  label,
  options,
  value,
  onChange,
  mono,
  className = "flex flex-wrap gap-2",
}: {
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={className}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          aria-label={option.spoken}
          onClick={() => onChange(option.value)}
          className={`min-h-10 min-w-10 px-3 py-2 text-sm rounded-lg border ${mono ? "font-mono" : ""} ${
            option.value === value
              ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white"
              : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-slate-500 dark:hover:border-slate-400"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function SizeChoices({ sizes, value, onChange }: {
  sizes: readonly number[];
  value: number;
  onChange: (size: number) => void;
}) {
  return (
    <Choices
      label="Size"
      mono
      options={sizes.map((size) => ({ value: size, label: `${size}×`, spoken: `${size} times` }))}
      value={value}
      onChange={onChange}
    />
  );
}

export function Stepper({ label, value, min, max, onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const button =
    "w-10 h-10 flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-slate-500 dark:hover:border-slate-400 disabled:opacity-40";
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1">
      <button type="button" aria-label={`Less: ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className={button}>
        <Minus className="w-4 h-4" aria-hidden />
      </button>
      <span aria-live="polite" className="w-10 text-center font-mono text-sm text-slate-900 dark:text-white">{value}</span>
      <button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} className={button}>
        <Plus className="w-4 h-4" aria-hidden />
      </button>
    </div>
  );
}

/** One thread, and the way to change it. */
export function ColorButton({ label, hideLabel, dmcNumber, onChange }: {
  label: string;
  /** Only read out, where a row of swatches explains itself. */
  hideLabel?: boolean;
  dmcNumber: string;
  onChange: (dmcNumber: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const color = getDmcColorByNumber(dmcNumber);
  return (
    <>
      <button
        type="button"
        onClick={() => setPicking(true)}
        aria-label={`${label}: DMC ${dmcNumber}${color ? `, ${color.name}` : ""}. Change`}
        className="min-h-10 flex items-center gap-2 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 hover:border-slate-500 dark:hover:border-slate-400 text-sm text-slate-600 dark:text-slate-300"
      >
        <span
          className="w-6 h-6 rounded border border-slate-300 dark:border-slate-500"
          style={{ backgroundColor: color?.hex }}
        />
        {!hideLabel && <span>{label}</span>}
        <span className="font-mono">{dmcNumber}</span>
      </button>
      {picking && (
        <TextColorPicker
          title="Choose a color"
          currentColor={color ?? null}
          onSelect={(chosen) => {
            onChange(chosen.dmcNumber);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

// Light canvas in both themes, so white and black thread both show on it.
const CANVAS = "#d9d4c5";
const GRID_LINE = "#c6c0ae";

/** Stitches drawn as squares. The canvas is sized to the chart, so they are never blurred or cut. */
export function ChartPreview({ grid, label, className = "", lines = true }: {
  grid: PixelGrid;
  /** Leave out where the button around it already says what it is. */
  label?: string;
  className?: string;
  lines?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const cell = Math.max(2, Math.min(12, Math.floor(480 / Math.max(width, height, 1))));

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = CANVAS;
    ctx.fillRect(0, 0, width * cell, height * cell);
    const gap = lines && cell > 3 ? 1 : 0;
    if (gap) {
      ctx.fillStyle = GRID_LINE;
      for (let x = 1; x <= width; x++) ctx.fillRect(x * cell - 1, 0, 1, height * cell);
      for (let y = 1; y <= height; y++) ctx.fillRect(0, y * cell - 1, width * cell, 1);
    }
    grid.forEach((row, y) => row.forEach((dmc, x) => {
      if (!dmc) return;
      ctx.fillStyle = getDmcColorByNumber(dmc)?.hex ?? "#000000";
      ctx.fillRect(x * cell, y * cell, cell - gap, cell - gap);
    }));
  }, [grid, width, height, cell, lines]);

  return (
    <canvas
      ref={ref}
      width={width * cell}
      height={height * cell}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`max-w-full ${className}`}
    />
  );
}

/** The preview box, the finished size under it, and what is wrong if it can't be added. */
export function PreviewBox({ grid, label, empty, size, notes = [], error }: {
  grid: PixelGrid;
  label: string;
  /** Shown while there is nothing to draw. */
  empty: string;
  /** The size to give, when it isn't the size of the drawing. */
  size?: { width: number; height: number };
  notes?: readonly (string | null)[];
  error?: string | null;
}) {
  const meshCount = useEditorStore((s) => s.meshCount);
  const width = size?.width ?? grid[0]?.length ?? 0;
  const height = size?.height ?? grid.length;
  return (
    <div className="mb-4">
      <div className="min-h-32 p-3 flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-900">
        {grid.length > 0 ? (
          <ChartPreview grid={grid} label={label} className="max-h-56" />
        ) : (
          <p className="text-sm text-slate-500 dark:text-slate-400">{empty}</p>
        )}
      </div>
      {width > 0 && height > 0 && (
        <p className="mt-2 text-center text-xs font-mono text-slate-500 dark:text-slate-400">
          {width} × {height} stitches, {inches(width / meshCount)} × {inches(height / meshCount)} in
        </p>
      )}
      <div role="status" className="text-sm text-slate-600 dark:text-slate-300">
        {notes.map((note) => note && <p key={note} className="mt-1">{note}</p>)}
        {error && <p role="alert" className="mt-1 text-red-700 dark:text-red-400">{error}</p>}
      </div>
    </div>
  );
}

/** Why a grid can't go on the canvas as it is. */
export function tooLarge(grid: PixelGrid, canvas: { width: number; height: number }): string | null {
  const width = grid[0]?.length ?? 0;
  if (width <= canvas.width && grid.length <= canvas.height) return null;
  return `Too large for this canvas, which is ${canvas.width} × ${canvas.height} stitches. Pick a smaller size.`;
}

export function PanelActions({ onClose, onAdd, disabled }: { onClose: () => void; onAdd: () => void; disabled: boolean }) {
  return (
    <div className="flex gap-3">
      <button
        type="button"
        onClick={onClose}
        className="flex-1 py-2.5 px-4 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600"
      >
        Cancel
      </button>
      <button
        type="button"
        onClick={onAdd}
        disabled={disabled}
        className="flex-1 py-2.5 px-4 bg-rose-900 text-white rounded-lg hover:bg-rose-950 disabled:opacity-50 disabled:cursor-not-allowed font-medium"
      >
        Add to Canvas
      </button>
    </div>
  );
}
