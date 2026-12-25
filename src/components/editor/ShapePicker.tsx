"use client";

import React, { useMemo } from "react";
import { X } from "lucide-react";
import { Modal } from "@/components/Modal";
import { useEditorStore } from "@/lib/store";
import { CANVAS_SHAPES, placeShape, type CanvasShapeId } from "@/lib/canvas-shapes";

/** A shape as it sits on a canvas this size, canvas included. */
export function ShapeDrawing({ id, width, height, className }: { id: CanvasShapeId | null; width: number; height: number; className?: string }) {
  const points = useMemo(
    () => (id ? placeShape(id, width, height).outline.map((p) => `${p.x},${p.y}`).join(" ") : null),
    [id, width, height],
  );
  const room = Math.max(width, height) * 0.03;
  return (
    <svg viewBox={`${-room} ${-room} ${width + room * 2} ${height + room * 2}`} className={className} aria-hidden="true">
      <rect width={width} height={height} fill="none" stroke="currentColor" strokeOpacity={0.35} vectorEffect="non-scaling-stroke" />
      {points && <polygon points={points} fill="currentColor" fillOpacity={0.15} stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

interface OutlineDialogProps {
  chosen: CanvasShapeId | null;
  onChoose: (id: CanvasShapeId | null) => void;
  onClose: () => void;
}

export function OutlineDialog({ chosen, onChoose, onClose }: OutlineDialogProps) {
  const gridWidth = useEditorStore((s) => s.gridWidth);
  const gridHeight = useEditorStore((s) => s.gridHeight);
  const options: { id: CanvasShapeId | null; name: string }[] = [{ id: null, name: "No outline" }, ...CANVAS_SHAPES];

  return (
    <Modal onClose={onClose}>
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
        <div className="flex items-center justify-between pl-5 pr-2 pt-2">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Finished shape</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <X className="h-5 w-5" aria-label="Close" />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-5">
          <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">
            Draws the outline of the piece on your canvas, as large as it fits, and marks bare stitches at its edge.
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {options.map(({ id, name }) => (
              <button
                key={id ?? "none"}
                type="button"
                onClick={() => {
                  onChoose(id);
                  onClose();
                }}
                aria-pressed={chosen === id}
                className={`flex flex-col items-center gap-2 rounded-lg border p-2 text-center text-xs ${
                  chosen === id
                    ? "border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900"
                    : "border-slate-200 text-slate-700 hover:border-slate-400 dark:border-slate-600 dark:text-slate-200 dark:hover:border-slate-400"
                }`}
              >
                <ShapeDrawing id={id} width={gridWidth} height={gridHeight} className="h-16 w-full" />
                {name}
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            The outline is kept on this device only. It doesn&apos;t print or export. Finishers cut to their own patterns, so check yours before you stitch to the line.
          </p>
        </div>
      </div>
    </Modal>
  );
}
