"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { X } from "lucide-react";
import { useEditorStore } from "@/lib/store";
import { DmcColor, DMC_PEARL_COTTON } from "@/lib/dmc-pearl-cotton";
import {
  SHAPES,
  Shape,
  ShapeFill,
  renderShape,
  shapeToGrid,
  defaultShapeSize,
  getShapeAspectRatio,
} from "@/lib/shapes";
import { Modal } from "@/components/Modal";

interface AddShapeDialogProps {
  onClose: () => void;
  onAddShape: (
    pixels: (string | null)[][],
    width: number,
    height: number,
    // The shape ITSELF, not a bitmap of it: resizing re-rasterises from the
    // geometry, so a shape scaled up on the canvas is as smooth as one added
    // at that size.
    shapeId?: string,
    dmcNumber?: string,
    fill?: ShapeFill
  ) => void;
  /** Goes under the heading: tabs for an app with more to add here, and what the other tabs hold. */
  tabs?: React.ReactNode;
  /** False while another tab is open. */
  showForm?: boolean;
}

export default function AddShapeDialog({ onClose, onAddShape, tabs, showForm = true }: AddShapeDialogProps) {
  const { currentColor, setCurrentColor, gridWidth, gridHeight } = useEditorStore();
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  // The size that drives the aspect-locked slider: the long side for a wide
  // shape, the height for a tall one, matching how displayWidth/Height derive.
  const sliderSizeFor = useCallback(
    (shape: Shape) => {
      const { width, height } = defaultShapeSize(shape, gridWidth, gridHeight);
      return shape.aspect >= 1 ? width : height;
    },
    [gridWidth, gridHeight]
  );

  // Shape settings
  const [selectedShape, setSelectedShape] = useState<Shape>(SHAPES[0]);
  // Scaled to the canvas, not a flat 20 stitches. A shape used to arrive as a
  // stamp in the corner of a 112x112 design and have to be scaled up by hand.
  const [size, setSize] = useState(() => sliderSizeFor(SHAPES[0]));
  const [keepAspectRatio, setKeepAspectRatio] = useState(true);
  const [customWidth, setCustomWidth] = useState(() => sliderSizeFor(SHAPES[0]));
  const [customHeight, setCustomHeight] = useState(() => sliderSizeFor(SHAPES[0]));
  const [filled, setFilled] = useState(true);
  const shapeFill: ShapeFill = filled ? "filled" : "outline";

  // The slider spans the whole canvas: a border or frame shape is meant to run
  // right to the edge.
  const maxSize = Math.max(10, gridWidth, gridHeight);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [colorSearch, setColorSearch] = useState("");

  // Use local color state that syncs with store
  const [selectedColor, setSelectedColor] = useState<DmcColor | null>(currentColor);

  const dmcNumber = selectedColor?.dmcNumber || "310"; // Default to black
  const fillColor = selectedColor?.hex || "#000000";

  // Filter colors based on search
  const filteredColors = colorSearch
    ? DMC_PEARL_COTTON.filter(
        (c) =>
          c.dmcNumber.includes(colorSearch) ||
          c.name.toLowerCase().includes(colorSearch.toLowerCase())
      ).slice(0, 50)
    : DMC_PEARL_COTTON.slice(0, 50);

  // Calculate dimensions based on size and aspect ratio.
  //
  // The aspect-locked slider drives ONE number and derives the other axis, so
  // on a non-square canvas it can run off the end: a square shape at the full
  // 100 of a 100 x 60 grid asks for 100 x 100, and the 40 rows past the bottom
  // are simply dropped when it lands. Scale the pair down until both fit —
  // keeping the ratio, because the point of the lock is the ratio.
  const aspectRatio = getShapeAspectRatio(selectedShape);
  const lockedSize = useMemo(() => {
    const w = aspectRatio >= 1 ? size : Math.round(size * aspectRatio);
    const h = aspectRatio >= 1 ? Math.round(size / aspectRatio) : size;
    const scale = Math.min(1, gridWidth / Math.max(1, w), gridHeight / Math.max(1, h));
    if (scale >= 1) return { width: Math.max(1, w), height: Math.max(1, h) };
    return {
      width: Math.max(1, Math.floor(w * scale)),
      height: Math.max(1, Math.floor(h * scale)),
    };
  }, [aspectRatio, size, gridWidth, gridHeight]);

  const displayWidth = keepAspectRatio
    ? lockedSize.width
    : Math.max(1, Math.min(customWidth, gridWidth));
  const displayHeight = keepAspectRatio
    ? lockedSize.height
    : Math.max(1, Math.min(customHeight, gridHeight));

  // Update custom dimensions when shape changes
  useEffect(() => {
    if (keepAspectRatio) {
      setCustomWidth(displayWidth);
      setCustomHeight(displayHeight);
    }
  }, [selectedShape, size, keepAspectRatio, displayWidth, displayHeight]);

  // Draw preview
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Rasterise the shape AT the requested size rather than stretching a
    // small bitmap, so the preview is exactly what lands on the canvas.
    const scaledPixels = renderShape(
      selectedShape,
      displayWidth,
      displayHeight,
      shapeFill
    );

    // Calculate cell size to fit in preview
    const maxWidth = canvas.width;
    const maxHeight = canvas.height;
    const cellSize = Math.min(
      Math.floor(maxWidth / displayWidth),
      Math.floor(maxHeight / displayHeight),
      10 // Max cell size
    );

    // Calculate offset to center
    const totalWidth = displayWidth * cellSize;
    const totalHeight = displayHeight * cellSize;
    const offsetX = Math.floor((maxWidth - totalWidth) / 2);
    const offsetY = Math.floor((maxHeight - totalHeight) / 2);

    // Clear canvas
    ctx.fillStyle = "#1c1c1c";
    ctx.fillRect(0, 0, maxWidth, maxHeight);

    // Draw grid background
    ctx.fillStyle = "#333333";
    ctx.fillRect(offsetX, offsetY, totalWidth, totalHeight);

    // Draw pixels
    for (let y = 0; y < scaledPixels.length; y++) {
      for (let x = 0; x < scaledPixels[y].length; x++) {
        if (scaledPixels[y][x]) {
          ctx.fillStyle = fillColor;
          ctx.fillRect(
            offsetX + x * cellSize,
            offsetY + y * cellSize,
            cellSize,
            cellSize
          );
        }
      }
    }

    // Draw subtle grid lines
    ctx.strokeStyle = "#525252";
    ctx.lineWidth = 0.5;
    for (let x = 0; x <= displayWidth; x++) {
      ctx.beginPath();
      ctx.moveTo(offsetX + x * cellSize, offsetY);
      ctx.lineTo(offsetX + x * cellSize, offsetY + totalHeight);
      ctx.stroke();
    }
    for (let y = 0; y <= displayHeight; y++) {
      ctx.beginPath();
      ctx.moveTo(offsetX, offsetY + y * cellSize);
      ctx.lineTo(offsetX + totalWidth, offsetY + y * cellSize);
      ctx.stroke();
    }
  }, [selectedShape, displayWidth, displayHeight, fillColor, shapeFill, showForm]);

  const handleAdd = useCallback(() => {
    const scaledPixels = renderShape(
      selectedShape,
      displayWidth,
      displayHeight,
      shapeFill
    );
    const grid = shapeToGrid(scaledPixels, dmcNumber);
    // Pass the shape id (not a bitmap) so resizing during placement re-renders
    // the geometry instead of nearest-neighbour-stretching this raster.
    onAddShape(grid, displayWidth, displayHeight, selectedShape.id, dmcNumber, shapeFill);
  }, [selectedShape, displayWidth, displayHeight, dmcNumber, shapeFill, onAddShape]);

  // Group shapes by category
  const categories = [...new Set(SHAPES.map(s => s.category))];

  return (
    <Modal onClose={onClose}>
      <div className="bg-white dark:bg-slate-800 rounded-xl p-6 w-full max-w-lg shadow-xl max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Add Shape</h2>
          <button
            onClick={onClose}
            className="-m-2.5 flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-5 h-5" aria-label="Close" />
          </button>
        </div>

        {tabs}
        {showForm && (<>
        {/* Shape selection */}
        {categories.map(category => (
          <div key={category} className="mb-4">
            <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">{category}</label>
            <div className="grid grid-cols-5 gap-2">
              {SHAPES.filter(s => s.category === category).map((shape) => (
                <button
                  key={shape.id}
                  onClick={() => setSelectedShape(shape)}
                  aria-pressed={selectedShape.id === shape.id}
                  className={`p-2 rounded-lg border transition-colors flex flex-col items-center ${
                    selectedShape.id === shape.id
                      ? "bg-slate-100 dark:bg-slate-700 border-slate-900 dark:border-white"
                      : "bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500"
                  }`}
                  title={shape.name}
                >
                  {/* Mini preview of shape */}
                  <div className="w-8 h-8 flex items-center justify-center">
                    <ShapeMiniPreview shape={shape} />
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 truncate w-full text-center">
                    {shape.name}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}

        {/* Size controls */}
        <div className="mb-4 p-3 bg-slate-100 dark:bg-slate-700/50 rounded-lg">
          <div className="flex items-center gap-2 mb-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={keepAspectRatio}
                onChange={(e) => setKeepAspectRatio(e.target.checked)}
                className="w-4 h-4 text-rose-900 bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 rounded focus:ring-rose-800"
              />
              <span className="text-slate-600 dark:text-slate-300 text-sm">Keep aspect ratio</span>
            </label>
            <div className="ml-auto flex rounded-lg overflow-hidden border border-slate-300 dark:border-slate-600">
              {(["filled", "outline"] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setFilled(mode === "filled")}
                  aria-pressed={shapeFill === mode}
                  className={`px-3 py-1 text-xs capitalize ${
                    shapeFill === mode
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                      : "bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          {keepAspectRatio ? (
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Size (stitches)
              </label>
              <input aria-label="Size (stitches)"
                type="range"
                min="5"
                max={maxSize}
                value={size}
                onChange={(e) => setSize(Number(e.target.value))}
                className="w-full"
              />
              <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 mt-1">
                <span>5</span>
                <span className="font-mono text-slate-900 dark:text-white">{size}</span>
                <span>{maxSize}</span>
              </div>
              <button
                onClick={() => setSize(sliderSizeFor(selectedShape))}
                className="mt-2 text-xs text-slate-900 dark:text-white underline underline-offset-2"
              >
                Fit to canvas ({gridWidth} × {gridHeight})
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Width</label>
                <input aria-label="Width"
                  type="number"
                  min="3"
                  max={gridWidth}
                  value={customWidth}
                  onChange={(e) => setCustomWidth(Number(e.target.value))}
                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Height</label>
                <input aria-label="Height"
                  type="number"
                  min="3"
                  max={gridHeight}
                  value={customHeight}
                  onChange={(e) => setCustomHeight(Number(e.target.value))}
                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
                />
              </div>
            </div>
          )}
        </div>

        {/* Color selector */}
        <div className="mb-4 p-3 bg-slate-100 dark:bg-slate-700/50 rounded-lg">
          <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Fill Color</label>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowColorPicker(!showColorPicker)}
              className="flex items-center gap-2 px-3 py-2 bg-white dark:bg-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600"
            >
              <div
                className="w-6 h-6 rounded border border-slate-300 dark:border-slate-500"
                style={{ backgroundColor: fillColor }}
              />
              <span className="text-sm text-slate-600 dark:text-slate-300">
                DMC {dmcNumber}
              </span>
              <svg className="w-4 h-4 text-slate-500 dark:text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {selectedColor?.name || "Black"}
            </span>
          </div>

          {/* Color picker dropdown */}
          {showColorPicker && (
            <div className="mt-3 p-3 bg-white dark:bg-slate-800 rounded-lg border border-slate-300 dark:border-slate-600">
              <input
                type="text"
                value={colorSearch}
                onChange={(e) => setColorSearch(e.target.value)}
                aria-label="Search by number or name" placeholder="Search by number or name..."
                className="w-full px-3 py-2 mb-3 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
              />
              <div className="grid grid-cols-8 gap-1 max-h-32 overflow-y-auto">
                {filteredColors.map((color) => (
                  <button
                    key={color.dmcNumber}
                    onClick={() => {
                      setSelectedColor(color);
                      setCurrentColor(color);
                      setShowColorPicker(false);
                      setColorSearch("");
                    }}
                    className={`w-7 h-7 rounded border-2 transition-all ${
                      selectedColor?.dmcNumber === color.dmcNumber
                        ? "border-white scale-110"
                        : "border-transparent hover:border-slate-400"
                    }`}
                    style={{ backgroundColor: color.hex }}
                    title={`DMC ${color.dmcNumber} - ${color.name}`}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Preview */}
        <div className="mb-4">
          <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Preview</label>
          <canvas
            ref={previewCanvasRef}
            role="img"
            aria-label="Preview of the shape"
            width={300}
            height={200}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-600"
          />
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 text-center">
            Size: {displayWidth} × {displayHeight} stitches
          </p>
        </div>

        {/* Tip */}
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
          Tip: After adding, click on the canvas to place the shape, then drag to reposition.
          Click Confirm or press Enter to commit.
        </p>

        {/* Actions */}
        <div className="flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 px-4 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600"
          >
            Cancel
          </button>
          <button
            onClick={handleAdd}
            className="flex-1 py-2.5 px-4 bg-rose-900 text-white rounded-lg hover:bg-rose-950 font-medium"
          >
            Add to Canvas
          </button>
        </div>
        </>)}
      </div>
    </Modal>
  );
}

// Mini preview component for shape buttons
function ShapeMiniPreview({ shape }: { shape: Shape }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const size = 24;
    canvas.width = size;
    canvas.height = size;

    // Rasterise the real geometry at thumbnail resolution. 16 cells is enough
    // to tell a star from a flower and small enough to stay crisp.
    const srcWidth = shape.aspect >= 1 ? 16 : Math.max(4, Math.round(16 * shape.aspect));
    const srcHeight = shape.aspect >= 1 ? Math.max(4, Math.round(16 / shape.aspect)) : 16;
    const pixels = renderShape(shape, srcWidth, srcHeight);

    const scale = Math.min(size / srcWidth, size / srcHeight) * 0.9;
    const drawWidth = srcWidth * scale;
    const drawHeight = srcHeight * scale;
    const offsetX = (size - drawWidth) / 2;
    const offsetY = (size - drawHeight) / 2;

    // Clear
    ctx.clearRect(0, 0, size, size);

    // Draw pixels
    // Mid grey: the tile behind it is near-white in light mode, near-black in dark.
    ctx.fillStyle = "#808080";
    const cellW = drawWidth / srcWidth;
    const cellH = drawHeight / srcHeight;

    for (let y = 0; y < srcHeight; y++) {
      for (let x = 0; x < srcWidth; x++) {
        if (pixels[y]?.[x]) {
          ctx.fillRect(
            offsetX + x * cellW,
            offsetY + y * cellH,
            cellW + 0.5,
            cellH + 0.5
          );
        }
      }
    }
  }, [shape]);

  return <canvas ref={canvasRef} width={24} height={24} aria-hidden="true" />;
}
