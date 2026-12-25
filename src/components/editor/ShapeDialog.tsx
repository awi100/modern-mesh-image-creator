"use client";

import React, { useMemo, useState } from "react";
import { useEditorStore } from "@/lib/store";
import { BORDERS, borderGrid, borderMinimum, type Border } from "@/lib/borders";
import { SIZES, type ChartColors } from "@/lib/chart-art";
import { borderSource, colorsForThread, maxInset, motifGrid, motifSource, type ChartSource } from "@/lib/chart-placement";
import { stampOnCanvas } from "@/lib/image-layer";
import { MOTIFS, MOTIF_CATEGORIES, type Motif } from "@/lib/motifs";
import type { PixelGrid } from "@/lib/layer-import";
import type { ThreadType } from "@/lib/threads";
import AddShapeDialog from "./AddShapeDialog";
import { ChartPreview, Choices, ColorButton, LABEL, PanelActions, PreviewBox, SizeChoices, Stepper, tooLarge } from "./ChartControls";

// The Shapes button: the shared AddShapeDialog, with motifs and borders as two
// more tabs in it.

const TABS = [
  { value: "shapes", label: "Shapes" },
  { value: "motifs", label: "Motifs" },
  { value: "borders", label: "Borders" },
] as const;

interface PanelProps {
  onClose: () => void;
  onAddChart: (source: ChartSource, step: number) => void;
}

export default function ShapeDialog({
  onClose,
  onAddShape,
  onAddChart,
}: PanelProps & Pick<React.ComponentProps<typeof AddShapeDialog>, "onAddShape">) {
  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>("shapes");
  return (
    <AddShapeDialog
      onClose={onClose}
      onAddShape={onAddShape}
      showForm={tab === "shapes"}
      tabs={
        <>
          <Choices label="Kind of shape" options={TABS} value={tab} onChange={setTab} className="grid grid-cols-3 gap-2 mb-4" />
          {/* Hidden, not removed: looking at another tab keeps the choices made. */}
          <div hidden={tab !== "motifs"}><MotifPanel onClose={onClose} onAddChart={onAddChart} /></div>
          <div hidden={tab !== "borders"}><BorderPanel onClose={onClose} onAddChart={onAddChart} /></div>
        </>
      }
    />
  );
}

/**
 * The chosen chart's colors: its own, in the nearest shades the design's thread
 * is sold in, until one is changed. Choosing another chart starts it fresh.
 */
function useChartColors(chart: { id: string; colors: ChartColors }, thread: ThreadType) {
  const [changed, setChanged] = useState<{ id: string; colors: ChartColors }>({ id: chart.id, colors: {} });
  const own = changed.id === chart.id ? changed.colors : null;
  const colors = useMemo(() => ({ ...colorsForThread(chart.colors, thread), ...own }), [chart, thread, own]);
  return {
    colors,
    isChanged: !!own && Object.keys(own).length > 0,
    change: (key: string, dmc: string) => setChanged({ id: chart.id, colors: { ...own, [key]: dmc } }),
    reset: () => setChanged({ id: chart.id, colors: {} }),
  };
}

function ColorRow({ colors, isChanged, change, reset }: ReturnType<typeof useChartColors>) {
  return (
    <div className="mb-4">
      <span className={LABEL}>Colors</span>
      <div className="flex flex-wrap gap-2">
        {Object.entries(colors).map(([key, dmc], i) => (
          <ColorButton key={key} label={`Color ${i + 1}`} hideLabel dmcNumber={dmc} onChange={(next) => change(key, next)} />
        ))}
        {isChanged && (
          <button
            type="button"
            onClick={reset}
            className="min-h-10 px-2 text-sm text-slate-900 dark:text-white underline underline-offset-4"
          >
            Reset colors
          </button>
        )}
      </div>
    </div>
  );
}

function PictureButton({ name, grid, selected, onSelect }: {
  name: string;
  grid: PixelGrid;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`p-2 flex flex-col items-center justify-between gap-1 rounded-lg border ${
        selected
          ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white"
          : "text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:border-slate-500 dark:hover:border-slate-400"
      }`}
    >
      <span className="h-16 flex items-center justify-center">
        <ChartPreview grid={grid} lines={false} className="max-h-16" />
      </span>
      <span className="text-xs text-center">{name}</span>
    </button>
  );
}

function MotifPanel({ onClose, onAddChart }: PanelProps) {
  const width = useEditorStore((s) => s.gridWidth);
  const height = useEditorStore((s) => s.gridHeight);
  const thread = useEditorStore((s) => s.threadType);
  const [category, setCategory] = useState<Motif["category"]>(MOTIF_CATEGORIES[0]);
  const [motif, setMotif] = useState<Motif>(MOTIFS[0]);
  const [size, setSize] = useState<number>(1);
  const palette = useChartColors(motif, thread);

  const pictures = useMemo(
    () => MOTIFS.filter((m) => m.category === category).map((m) => ({ motif: m, grid: motifGrid(m, 1, m.colors) })),
    [category],
  );
  const grid = useMemo(() => motifGrid(motif, size, palette.colors), [motif, size, palette.colors]);
  const error = tooLarge(grid, { width, height });

  return (
    <>
      <Choices
        label="Category"
        options={MOTIF_CATEGORIES.map((c) => ({ value: c, label: c }))}
        value={category}
        onChange={(next) => {
          setCategory(next);
          setMotif(MOTIFS.find((m) => m.category === next)!);
        }}
        className="flex flex-wrap gap-2 mb-3"
      />
      <div role="group" aria-label={`${category} motifs`} className="grid grid-cols-3 sm:grid-cols-5 gap-2 mb-4">
        {pictures.map((p) => (
          <PictureButton key={p.motif.id} name={p.motif.name} grid={p.grid} selected={p.motif.id === motif.id} onSelect={() => setMotif(p.motif)} />
        ))}
      </div>
      <div className="mb-4">
        <span className={LABEL}>Size</span>
        <SizeChoices sizes={SIZES} value={size} onChange={setSize} />
      </div>
      <ColorRow {...palette} />
      <PreviewBox grid={grid} label={`Preview of ${motif.name}`} empty="" error={error} />
      <PanelActions
        onClose={onClose}
        disabled={!!error}
        onAdd={() => onAddChart(motifSource(motif, palette.colors), SIZES.indexOf(size as (typeof SIZES)[number]))}
      />
    </>
  );
}

const BORDER_PICTURES = BORDERS.map((b) => ({ border: b, grid: borderGrid(b, 43, 29, 1)! }));

function BorderPanel({ onClose, onAddChart }: PanelProps) {
  const width = useEditorStore((s) => s.gridWidth);
  const height = useEditorStore((s) => s.gridHeight);
  const thread = useEditorStore((s) => s.threadType);
  const [border, setBorder] = useState<Border>(BORDERS[0]);
  const [size, setSize] = useState<number>(1);
  const [chosenInset, setInset] = useState(2);
  const palette = useChartColors(border, thread);

  const furthest = maxInset(border, size, { width, height });
  const inset = Math.max(0, Math.min(chosenInset, furthest));
  const grid = useMemo(() => {
    const drawn = borderGrid(border, width - 2 * inset, height - 2 * inset, size, palette.colors);
    return drawn ? stampOnCanvas(drawn, inset, inset, width, height) : [];
  }, [border, width, height, size, inset, palette.colors]);

  return (
    <>
      <div role="group" aria-label="Borders" className="grid grid-cols-3 sm:grid-cols-5 gap-2 mb-4">
        {BORDER_PICTURES.map((p) => (
          <PictureButton key={p.border.id} name={p.border.name} grid={p.grid} selected={p.border.id === border.id} onSelect={() => setBorder(p.border)} />
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-x-6 gap-y-4">
        <div>
          <span className={LABEL}>Size</span>
          <SizeChoices sizes={SIZES} value={size} onChange={setSize} />
        </div>
        <div>
          <span className={LABEL}>Stitches in from the edge</span>
          <Stepper label="Stitches in from the edge" value={inset} min={0} max={Math.max(0, furthest)} onChange={setInset} />
        </div>
      </div>
      <ColorRow {...palette} />
      <PreviewBox
        grid={grid}
        label={`Preview of the ${border.name} border on your canvas`}
        empty="No room for this border."
        size={{ width: width - 2 * inset, height: height - 2 * inset }}
        error={
          furthest < 0
            ? `At this size it needs ${borderMinimum(border, size)} stitches each way. Your canvas is ${width} × ${height}. Pick a smaller size.`
            : null
        }
      />
      <PanelActions
        onClose={onClose}
        disabled={furthest < 0}
        onAdd={() => onAddChart(borderSource(border, size, palette.colors, { width, height }), -inset)}
      />
    </>
  );
}
