"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useEditorStore } from "@/lib/store";
import { inches } from "@/lib/inches";
import { scalePixelGrid, createEmptyGrid, PixelGrid } from "@/lib/color-utils";
import { getDmcColorByNumber } from "@/lib/dmc-pearl-cotton";
import type { MeshCount } from "@/lib/yarn-calculator";
import { Modal } from "@/components/Modal";

// Built-in preset canvas sizes
const BUILTIN_PRESETS = [
  { name: "Coaster", width: 4, height: 4 },
  { name: "Small Ornament", width: 5, height: 5 },
  { name: "Ornament", width: 6, height: 6 },
  { name: "Square (8\")", width: 8, height: 8 },
  { name: "Square (10\")", width: 10, height: 10 },
  { name: "Pillow (12\")", width: 12, height: 12 },
  { name: "Pillow (14\")", width: 14, height: 14 },
  { name: "Rectangle (9×12)", width: 9, height: 12 },
  { name: "Rectangle (12×16)", width: 12, height: 16 },
  { name: "Belt (2×36)", width: 2, height: 36 },
];

type ResizeMode = "scale" | "crop";
type AnchorPosition = "tl" | "tc" | "tr" | "ml" | "mc" | "mr" | "bl" | "bc" | "br";
type DragHandle = "top" | "bottom" | "left" | "right" | null;

interface CustomPreset {
  id: string;
  name: string;
  widthInches: number;
  heightInches: number;
}

interface CanvasResizeProps {
  onClose: () => void;
}

export default function CanvasResize({ onClose }: CanvasResizeProps) {
  const {
    widthInches,
    heightInches,
    meshCount,
    gridWidth,
    gridHeight,
    flattenLayers,
    setDesignInfo,
    initializeGrid,
    saveToHistory,
  } = useEditorStore();

  const [newWidthInches, setNewWidthInches] = useState(widthInches);
  const [newHeightInches, setNewHeightInches] = useState(heightInches);
  const newMeshCount = meshCount; // Use design's current mesh count
  const [resizeMode, setResizeMode] = useState<ResizeMode>("crop");
  const [anchorPosition, setAnchorPosition] = useState<AnchorPosition>("mc"); // middle-center default
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);

  // Interactive crop state
  const [cropOffsets, setCropOffsets] = useState({ top: 0, bottom: 0, left: 0, right: 0 });
  const [dragHandle, setDragHandle] = useState<DragHandle>(null);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0, offset: 0 });
  const previewRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const newGridWidth = Math.round(newWidthInches * newMeshCount);
  const newGridHeight = Math.round(newHeightInches * newMeshCount);

  // Check if using interactive crop (has crop offsets)
  const hasInteractiveCrop = cropOffsets.top > 0 || cropOffsets.bottom > 0 || cropOffsets.left > 0 || cropOffsets.right > 0;

  const isSizeChanged = newGridWidth !== gridWidth || newGridHeight !== gridHeight || newMeshCount !== meshCount || hasInteractiveCrop;

  // Calculate offset based on anchor position
  const getAnchorOffset = (
    oldWidth: number,
    oldHeight: number,
    newWidth: number,
    newHeight: number,
    anchor: AnchorPosition
  ): { x: number; y: number } => {
    const diffX = newWidth - oldWidth;
    const diffY = newHeight - oldHeight;

    const xOffsets: Record<string, number> = {
      l: 0,
      c: Math.floor(diffX / 2),
      r: diffX,
    };

    const yOffsets: Record<string, number> = {
      t: 0,
      m: Math.floor(diffY / 2),
      b: diffY,
    };

    return {
      x: xOffsets[anchor[1]] || 0,
      y: yOffsets[anchor[0]] || 0,
    };
  };

  // Get current grid for preview
  const currentGrid = useMemo(() => flattenLayers(), [flattenLayers]);

  // Common canvas sizes in inches (both orientations checked)
  const TRIM_SIZES = [
    { w: 4, h: 4 }, { w: 5, h: 5 }, { w: 6, h: 6 },
    { w: 4, h: 6 }, { w: 5, h: 7 }, { w: 6, h: 8 },
    { w: 8, h: 8 }, { w: 8, h: 10 }, { w: 9, h: 12 },
    { w: 10, h: 10 }, { w: 12, h: 12 }, { w: 12, h: 16 },
    { w: 14, h: 14 },
  ];

  // Trim to content — find bounding box, snap to smallest common size that fits
  const handleTrimToContent = () => {
    const grid = currentGrid;
    let minX = gridWidth, minY = gridHeight, maxX = -1, maxY = -1;

    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        if (grid[y]?.[x] !== null) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < 0) return; // No content found

    const contentW = maxX - minX + 1;
    const contentH = maxY - minY + 1;
    const contentWInches = contentW / meshCount;
    const contentHInches = contentH / meshCount;

    // Find smallest common size that fits the content (try both orientations)
    let bestW = contentWInches;
    let bestH = contentHInches;
    let bestArea = Infinity;

    for (const size of TRIM_SIZES) {
      // Try normal orientation
      if (size.w >= contentWInches && size.h >= contentHInches) {
        const area = size.w * size.h;
        if (area < bestArea) {
          bestW = size.w;
          bestH = size.h;
          bestArea = area;
        }
      }
      // Try flipped orientation
      if (size.h >= contentWInches && size.w >= contentHInches) {
        const area = size.w * size.h;
        if (area < bestArea) {
          bestW = size.h;
          bestH = size.w;
          bestArea = area;
        }
      }
    }

    // Convert to grid pixels and center the content
    const targetGridW = Math.round(bestW * meshCount);
    const targetGridH = Math.round(bestH * meshCount);

    // Center the content within the target size
    const centerX = Math.floor(minX + contentW / 2);
    const centerY = Math.floor(minY + contentH / 2);
    const cropLeft = Math.max(0, centerX - Math.floor(targetGridW / 2));
    const cropTop = Math.max(0, centerY - Math.floor(targetGridH / 2));
    const cropRight = Math.max(0, gridWidth - cropLeft - targetGridW);
    const cropBottom = Math.max(0, gridHeight - cropTop - targetGridH);

    setCropOffsets({
      top: Math.max(0, cropTop),
      bottom: Math.max(0, cropBottom),
      left: Math.max(0, cropLeft),
      right: Math.max(0, cropRight),
    });
    setResizeMode("crop");
  };

  // Calculate effective crop dimensions based on drag offsets
  const effectiveCrop = useMemo(() => {
    const keepWidth = gridWidth - cropOffsets.left - cropOffsets.right;
    const keepHeight = gridHeight - cropOffsets.top - cropOffsets.bottom;
    return {
      left: cropOffsets.left,
      top: cropOffsets.top,
      width: Math.max(1, keepWidth),
      height: Math.max(1, keepHeight),
    };
  }, [gridWidth, gridHeight, cropOffsets]);

  // Update newWidthInches/newHeightInches when crop offsets change
  useEffect(() => {
    if (resizeMode === "crop" && (cropOffsets.top !== 0 || cropOffsets.bottom !== 0 || cropOffsets.left !== 0 || cropOffsets.right !== 0)) {
      const newWidth = effectiveCrop.width / meshCount;
      const newHeight = effectiveCrop.height / meshCount;
      setNewWidthInches(Math.round(newWidth * 10) / 10);
      setNewHeightInches(Math.round(newHeight * 10) / 10);
    }
  }, [cropOffsets, effectiveCrop, meshCount, resizeMode]);

  // Reset crop offsets when switching modes or dimensions change manually
  useEffect(() => {
    setCropOffsets({ top: 0, bottom: 0, left: 0, right: 0 });
  }, [resizeMode]);

  // Draw preview canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || resizeMode !== "crop") return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Calculate preview scale to fit in container
    const maxPreviewWidth = 280;
    const maxPreviewHeight = 200;
    const scale = Math.min(
      maxPreviewWidth / gridWidth,
      maxPreviewHeight / gridHeight,
      4 // Max 4px per cell
    );

    canvas.width = gridWidth * scale;
    canvas.height = gridHeight * scale;

    // Draw grid with crop overlay
    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const dmcNumber = currentGrid[y]?.[x];
        const isCropped = x < cropOffsets.left ||
                          x >= gridWidth - cropOffsets.right ||
                          y < cropOffsets.top ||
                          y >= gridHeight - cropOffsets.bottom;

        if (dmcNumber) {
          const color = getDmcColorByNumber(dmcNumber);
          ctx.fillStyle = color?.hex || "#808080";
        } else {
          ctx.fillStyle = "#f0f0f0";
        }

        ctx.fillRect(x * scale, y * scale, scale, scale);

        // Add dark overlay for cropped areas
        if (isCropped) {
          ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
          ctx.fillRect(x * scale, y * scale, scale, scale);
        }
      }
    }

    // Draw crop boundary lines
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(
      cropOffsets.left * scale,
      cropOffsets.top * scale,
      effectiveCrop.width * scale,
      effectiveCrop.height * scale
    );
    ctx.setLineDash([]);
  }, [currentGrid, gridWidth, gridHeight, cropOffsets, effectiveCrop, resizeMode]);

  // Mouse/touch handlers for draggable crop handles
  const handleDragStart = useCallback((e: React.MouseEvent | React.TouchEvent, handle: DragHandle) => {
    e.preventDefault();
    const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;

    const currentOffset = handle === "top" ? cropOffsets.top :
                          handle === "bottom" ? cropOffsets.bottom :
                          handle === "left" ? cropOffsets.left :
                          cropOffsets.right;

    setDragHandle(handle);
    setDragStart({ x: clientX, y: clientY, offset: currentOffset });
  }, [cropOffsets]);

  const handleDragMove = useCallback((e: MouseEvent | TouchEvent) => {
    if (!dragHandle || !canvasRef.current) return;

    const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;

    const canvas = canvasRef.current;
    const scale = canvas.width / gridWidth;

    let delta: number;
    if (dragHandle === "top" || dragHandle === "bottom") {
      delta = (clientY - dragStart.y) / scale;
    } else {
      delta = (clientX - dragStart.x) / scale;
    }

    // For top/left, moving down/right increases crop, for bottom/right, moving up/left increases crop
    if (dragHandle === "bottom" || dragHandle === "right") {
      delta = -delta;
    }

    const newOffset = Math.max(0, Math.round(dragStart.offset + delta));

    // Limit so we don't crop more than available
    const maxCrop = dragHandle === "top" || dragHandle === "bottom"
      ? gridHeight - 1 - (dragHandle === "top" ? cropOffsets.bottom : cropOffsets.top)
      : gridWidth - 1 - (dragHandle === "left" ? cropOffsets.right : cropOffsets.left);

    setCropOffsets(prev => ({
      ...prev,
      [dragHandle]: Math.min(newOffset, maxCrop),
    }));
  }, [dragHandle, dragStart, gridWidth, gridHeight, cropOffsets]);

  const handleDragEnd = useCallback(() => {
    setDragHandle(null);
  }, []);

  // Add/remove global mouse listeners for dragging
  useEffect(() => {
    if (dragHandle) {
      window.addEventListener("mousemove", handleDragMove);
      window.addEventListener("mouseup", handleDragEnd);
      window.addEventListener("touchmove", handleDragMove);
      window.addEventListener("touchend", handleDragEnd);
      return () => {
        window.removeEventListener("mousemove", handleDragMove);
        window.removeEventListener("mouseup", handleDragEnd);
        window.removeEventListener("touchmove", handleDragMove);
        window.removeEventListener("touchend", handleDragEnd);
      };
    }
  }, [dragHandle, handleDragMove, handleDragEnd]);

  // Fetch custom presets on mount
  useEffect(() => {
    fetch("/api/canvas-presets")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) {
          setCustomPresets(data);
        }
      })
      .catch((err) => console.error("Failed to load presets:", err));
  }, []);

  const handleApply = () => {
    if (!isSizeChanged && !hasInteractiveCrop) {
      onClose();
      return;
    }

    // Capture pre-crop state so undo can restore it
    const { layers: preCropLayers, activeLayerIndex: preCropActiveLayer, gridWidth: preCropW, gridHeight: preCropH, widthInches: preCropWIn, heightInches: preCropHIn } = useEditorStore.getState();
    const preCropSnapshot = {
      layers: preCropLayers.map(l => ({ ...l, grid: l.grid.map(row => [...row]) })),
      activeLayerIndex: preCropActiveLayer,
      timestamp: Date.now(),
      // Store dimensions so undo can restore them
      gridWidth: preCropW,
      gridHeight: preCropH,
      widthInches: preCropWIn,
      heightInches: preCropHIn,
    };

    // Get flattened grid
    const sourceGrid = flattenLayers();
    let newGrid: PixelGrid;

    if (resizeMode === "scale") {
      // Scale existing content to fit new dimensions
      newGrid = scalePixelGrid(sourceGrid, newGridWidth, newGridHeight);
    } else if (hasInteractiveCrop) {
      // Use interactive crop offsets
      const cropWidth = effectiveCrop.width;
      const cropHeight = effectiveCrop.height;
      newGrid = createEmptyGrid(cropWidth, cropHeight);

      for (let y = 0; y < cropHeight; y++) {
        for (let x = 0; x < cropWidth; x++) {
          const sourceX = x + effectiveCrop.left;
          const sourceY = y + effectiveCrop.top;
          newGrid[y][x] = sourceGrid[sourceY]?.[sourceX] ?? null;
        }
      }

      // Update dimensions to match crop
      setDesignInfo({
        widthInches: cropWidth / meshCount,
        heightInches: cropHeight / meshCount,
        meshCount: meshCount as MeshCount,
      });

      initializeGrid(cropWidth, cropHeight, newGrid);

      // Inject pre-crop state into history so undo restores the original canvas.
      // The post-crop entry carries its size too, as the anchor branch's does:
      // without it, crop → undo → redo restored the cropped layers but left
      // the canvas at its pre-crop size, and drawing below the cropped height
      // threw (the store copies the row it edits, and that row did not exist).
      const state = useEditorStore.getState();
      useEditorStore.setState({
        history: [preCropSnapshot, {
          layers: state.layers.map(l => ({ ...l, grid: l.grid.map(row => [...row]) })),
          activeLayerIndex: state.activeLayerIndex,
          timestamp: Date.now(),
          gridWidth: cropWidth,
          gridHeight: cropHeight,
          widthInches: cropWidth / meshCount,
          heightInches: cropHeight / meshCount,
        }],
        historyIndex: 1,
        // initializeGrid is the loader and marks the design saved; a crop is
        // an edit, and was never auto-saved while the header said "Saved".
        isDirty: true,
      });

      onClose();
      return;
    } else {
      // Crop/extend: create new grid and copy content based on anchor
      newGrid = createEmptyGrid(newGridWidth, newGridHeight);
      const offset = getAnchorOffset(gridWidth, gridHeight, newGridWidth, newGridHeight, anchorPosition);

      // Copy existing content with offset
      for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
          const newX = x + offset.x;
          const newY = y + offset.y;

          if (newX >= 0 && newX < newGridWidth && newY >= 0 && newY < newGridHeight) {
            newGrid[newY][newX] = sourceGrid[y]?.[x] ?? null;
          }
        }
      }
    }

    setDesignInfo({
      widthInches: newWidthInches,
      heightInches: newHeightInches,
      meshCount: meshCount as MeshCount,
    });

    initializeGrid(newGridWidth, newGridHeight, newGrid);

    // Inject pre-crop state into history so undo restores the original canvas
    const state = useEditorStore.getState();
    useEditorStore.setState({
      history: [preCropSnapshot, {
        layers: state.layers.map(l => ({ ...l, grid: l.grid.map(row => [...row]) })),
        activeLayerIndex: state.activeLayerIndex,
        timestamp: Date.now(),
        gridWidth: newGridWidth,
        gridHeight: newGridHeight,
        widthInches: newWidthInches,
        heightInches: newHeightInches,
      }],
      historyIndex: 1,
      isDirty: true, // see the crop branch above
    });

    onClose();
  };

  // Preview description
  const previewDescription = useMemo(() => {
    if (!isSizeChanged) return "No changes";

    if (resizeMode === "scale") {
      return "Design will be stretched/shrunk to fit new dimensions";
    } else if (hasInteractiveCrop) {
      const parts = [];
      if (cropOffsets.top > 0) parts.push(`${cropOffsets.top} from top`);
      if (cropOffsets.bottom > 0) parts.push(`${cropOffsets.bottom} from bottom`);
      if (cropOffsets.left > 0) parts.push(`${cropOffsets.left} from left`);
      if (cropOffsets.right > 0) parts.push(`${cropOffsets.right} from right`);
      return `Cropping ${parts.join(", ")}`;
    } else {
      const widthChange = newGridWidth - gridWidth;
      const heightChange = newGridHeight - gridHeight;

      const parts = [];
      if (widthChange > 0) parts.push(`${widthChange} columns added`);
      else if (widthChange < 0) parts.push(`${Math.abs(widthChange)} columns removed`);

      if (heightChange > 0) parts.push(`${heightChange} rows added`);
      else if (heightChange < 0) parts.push(`${Math.abs(heightChange)} rows removed`);

      return parts.length > 0 ? parts.join(", ") : "No change in grid size";
    }
  }, [resizeMode, newGridWidth, newGridHeight, gridWidth, gridHeight, isSizeChanged, hasInteractiveCrop, cropOffsets]);

  // Final dimensions for display (use effectiveCrop when using interactive crop)
  const finalWidth = hasInteractiveCrop ? effectiveCrop.width : newGridWidth;
  const finalHeight = hasInteractiveCrop ? effectiveCrop.height : newGridHeight;

  return (
    <Modal onClose={onClose}>
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Resize Canvas</h2>
          <button
            onClick={onClose}
            className="-m-2.5 flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          aria-label="Close"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Current size */}
          <div className="p-3 bg-slate-100 dark:bg-slate-700 rounded-lg">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Current: <span className="text-slate-900 dark:text-white">{inches(widthInches)}&quot; × {inches(heightInches)}&quot;</span> at{" "}
              <span className="text-slate-900 dark:text-white">{meshCount}</span> mesh ={" "}
              <span className="text-slate-900 dark:text-white font-medium">{gridWidth} × {gridHeight}</span> stitches
            </p>
          </div>

          {/* Preset sizes */}
          <div>
            <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Preset Sizes</label>
            <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto">
              {BUILTIN_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  onClick={() => {
                    setNewWidthInches(preset.width);
                    setNewHeightInches(preset.height);
                  }}
                  aria-pressed={newWidthInches === preset.width && newHeightInches === preset.height}
                  className={`px-3 py-2 text-sm rounded-lg border transition-colors text-left ${
                    newWidthInches === preset.width && newHeightInches === preset.height
                      ? "bg-slate-100 dark:bg-slate-700 border-slate-900 dark:border-white text-slate-900 dark:text-white"
                      : "bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-500"
                  }`}
                >
                  {preset.name}
                  <span className="text-slate-500 dark:text-slate-400 ml-1">({preset.width}×{preset.height})</span>
                </button>
              ))}
              {customPresets.map((preset) => (
                <button
                  key={preset.id}
                  aria-pressed={newWidthInches === preset.widthInches && newHeightInches === preset.heightInches}
                  onClick={() => {
                    setNewWidthInches(preset.widthInches);
                    setNewHeightInches(preset.heightInches);
                  }}
                  className={`px-3 py-2 text-sm rounded-lg border transition-colors text-left ${
                    newWidthInches === preset.widthInches && newHeightInches === preset.heightInches
                      ? "bg-slate-100 dark:bg-slate-700 border-slate-900 dark:border-white text-slate-900 dark:text-white"
                      : "bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-500"
                  }`}
                >
                  {preset.name}
                  <span className="text-slate-500 dark:text-slate-400 ml-1">({preset.widthInches}×{preset.heightInches})</span>
                </button>
              ))}
            </div>
          </div>

          {/* Custom dimensions */}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Width (in)</label>
              <input aria-label="Width (in)"
                type="number"
                min="1"
                max="36"
                step="0.5"
                value={newWidthInches}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setNewWidthInches(val);
                  // In crop mode, update crop offsets to center content at this size
                  if (resizeMode === "crop" && val > 0 && val <= widthInches) {
                    const targetGridW = Math.round(val * meshCount);
                    const trimLeft = Math.max(0, Math.floor((gridWidth - targetGridW) / 2));
                    const trimRight = Math.max(0, gridWidth - targetGridW - trimLeft);
                    setCropOffsets(prev => ({ ...prev, left: trimLeft, right: trimRight }));
                  }
                }}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-800"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Height (in)</label>
              <input aria-label="Height (in)"
                type="number"
                min="1"
                max="36"
                step="0.5"
                value={newHeightInches}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setNewHeightInches(val);
                  // In crop mode, update crop offsets to center content at this size
                  if (resizeMode === "crop" && val > 0 && val <= heightInches) {
                    const targetGridH = Math.round(val * meshCount);
                    const trimTop = Math.max(0, Math.floor((gridHeight - targetGridH) / 2));
                    const trimBottom = Math.max(0, gridHeight - targetGridH - trimTop);
                    setCropOffsets(prev => ({ ...prev, top: trimTop, bottom: trimBottom }));
                  }
                }}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-800"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Mesh</label>
              <div className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white">
                {meshCount}
              </div>
            </div>
          </div>

          {/* Resize mode */}
          <div>
            <label className="block text-sm text-slate-500 dark:text-slate-400 mb-3">How should the design be resized?</label>
            <div className="space-y-2">
              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  resizeMode === "scale"
                    ? "bg-slate-100 dark:bg-slate-700 border-slate-900 dark:border-white"
                    : "bg-slate-100 dark:bg-slate-700/50 border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500"
                }`}
              >
                <input
                  type="radio"
                  name="resizeMode"
                  value="scale"
                  checked={resizeMode === "scale"}
                  onChange={() => setResizeMode("scale")}
                  className="mt-0.5 w-4 h-4 text-rose-900 bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-500"
                />
                <div>
                  <span className="text-slate-900 dark:text-white font-medium">Scale Design</span>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Stretch or shrink the entire design to fit the new canvas size
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  resizeMode === "crop"
                    ? "bg-slate-100 dark:bg-slate-700 border-slate-900 dark:border-white"
                    : "bg-slate-100 dark:bg-slate-700/50 border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500"
                }`}
              >
                <input
                  type="radio"
                  name="resizeMode"
                  value="crop"
                  checked={resizeMode === "crop"}
                  onChange={() => setResizeMode("crop")}
                  className="mt-0.5 w-4 h-4 text-rose-900 bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-500"
                />
                <div>
                  <span className="text-slate-900 dark:text-white font-medium">Crop / Extend</span>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Keep design at current scale, crop edges or add empty space
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* Trim to Content */}
          <button
            onClick={handleTrimToContent}
            className="w-full px-4 py-3 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors text-sm font-medium"
          >
            Trim to Content
            <span className="block text-xs text-slate-500 dark:text-slate-400 font-normal mt-0.5">
              Auto-crop empty space around the design
            </span>
          </button>

          {/* Interactive Crop Preview (only for crop mode) */}
          {resizeMode === "crop" && (
            <div>
              <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Drag edges to crop</label>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                Drag the red handles, or type how much to take off each side
              </p>
              <div ref={previewRef} className="relative flex justify-center items-center bg-slate-200 dark:bg-slate-900 rounded-lg p-4">
                <div className="relative">
                  <canvas ref={canvasRef} role="img" aria-label="The design, with the part to be cropped shaded" className="border border-slate-300 dark:border-slate-600 rounded" />

                  {/* Drag handles */}
                  {/* Top handle */}
                  <div
                    className="absolute left-1/2 -translate-x-1/2 cursor-ns-resize group"
                    style={{ top: `${(cropOffsets.top / gridHeight) * 100}%` }}
                    onMouseDown={(e) => handleDragStart(e, "top")}
                    onTouchStart={(e) => handleDragStart(e, "top")}
                  >
                    <div className={`w-12 h-3 -mt-1.5 rounded-full flex items-center justify-center transition-colors ${
                      dragHandle === "top" ? "bg-rose-500" : "bg-rose-600 group-hover:bg-rose-500"
                    }`}>
                      <div className="w-6 h-0.5 bg-white/70 rounded" />
                    </div>
                    {cropOffsets.top > 0 && (
                      <span className="absolute left-1/2 -translate-x-1/2 -top-5 font-mono text-xs text-slate-900 dark:text-white whitespace-nowrap">
                        -{cropOffsets.top} rows
                      </span>
                    )}
                  </div>

                  {/* Bottom handle */}
                  <div
                    className="absolute left-1/2 -translate-x-1/2 cursor-ns-resize group"
                    style={{ bottom: `${(cropOffsets.bottom / gridHeight) * 100}%` }}
                    onMouseDown={(e) => handleDragStart(e, "bottom")}
                    onTouchStart={(e) => handleDragStart(e, "bottom")}
                  >
                    <div className={`w-12 h-3 -mb-1.5 rounded-full flex items-center justify-center transition-colors ${
                      dragHandle === "bottom" ? "bg-rose-500" : "bg-rose-600 group-hover:bg-rose-500"
                    }`}>
                      <div className="w-6 h-0.5 bg-white/70 rounded" />
                    </div>
                    {cropOffsets.bottom > 0 && (
                      <span className="absolute left-1/2 -translate-x-1/2 -bottom-5 font-mono text-xs text-slate-900 dark:text-white whitespace-nowrap">
                        -{cropOffsets.bottom} rows
                      </span>
                    )}
                  </div>

                  {/* Left handle */}
                  <div
                    className="absolute top-1/2 -translate-y-1/2 cursor-ew-resize group"
                    style={{ left: `${(cropOffsets.left / gridWidth) * 100}%` }}
                    onMouseDown={(e) => handleDragStart(e, "left")}
                    onTouchStart={(e) => handleDragStart(e, "left")}
                  >
                    <div className={`w-3 h-12 -ml-1.5 rounded-full flex items-center justify-center transition-colors ${
                      dragHandle === "left" ? "bg-rose-500" : "bg-rose-600 group-hover:bg-rose-500"
                    }`}>
                      <div className="w-0.5 h-6 bg-white/70 rounded" />
                    </div>
                    {cropOffsets.left > 0 && (
                      <span className="absolute top-1/2 -translate-y-1/2 -left-8 font-mono text-xs text-slate-900 dark:text-white whitespace-nowrap">
                        -{cropOffsets.left}
                      </span>
                    )}
                  </div>

                  {/* Right handle */}
                  <div
                    className="absolute top-1/2 -translate-y-1/2 cursor-ew-resize group"
                    style={{ right: `${(cropOffsets.right / gridWidth) * 100}%` }}
                    onMouseDown={(e) => handleDragStart(e, "right")}
                    onTouchStart={(e) => handleDragStart(e, "right")}
                  >
                    <div className={`w-3 h-12 -mr-1.5 rounded-full flex items-center justify-center transition-colors ${
                      dragHandle === "right" ? "bg-rose-500" : "bg-rose-600 group-hover:bg-rose-500"
                    }`}>
                      <div className="w-0.5 h-6 bg-white/70 rounded" />
                    </div>
                    {cropOffsets.right > 0 && (
                      <span className="absolute top-1/2 -translate-y-1/2 -right-8 font-mono text-xs text-slate-900 dark:text-white whitespace-nowrap">
                        -{cropOffsets.right}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* The same crop by number, for a keyboard or an exact count. */}
              <div className="mt-3 grid grid-cols-4 gap-2">
                {(["top", "bottom", "left", "right"] as const).map((side) => {
                  const rows = side === "top" || side === "bottom";
                  const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
                  const most = (rows ? gridHeight : gridWidth) - 1 - cropOffsets[opposite[side]];
                  return (
                    <label key={side} className="block text-xs text-slate-500 dark:text-slate-400">
                      <span className="capitalize">{side}</span>
                      <span className="sr-only">{rows ? " rows to crop" : " columns to crop"}</span>
                      <input
                        type="number"
                        min={0}
                        max={most}
                        value={cropOffsets[side]}
                        onChange={(e) => {
                          const value = Math.max(0, Math.min(most, Math.round(Number(e.target.value)) || 0));
                          setCropOffsets((prev) => ({ ...prev, [side]: value }));
                        }}
                        className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-slate-100 px-2 font-mono text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-700 dark:text-white"
                      />
                    </label>
                  );
                })}
              </div>

              {/* Reset crop button */}
              {hasInteractiveCrop && (
                <button
                  onClick={() => setCropOffsets({ top: 0, bottom: 0, left: 0, right: 0 })}
                  className="mt-2 w-full py-1.5 text-sm text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition-colors"
                >
                  Reset crop
                </button>
              )}

              {/* Crop summary */}
              {hasInteractiveCrop && (
                <div className="mt-2 p-2 bg-slate-100 dark:bg-slate-700 rounded text-xs text-slate-700 dark:text-slate-300">
                  Cropping to {effectiveCrop.width} × {effectiveCrop.height} stitches
                </div>
              )}
            </div>
          )}

          {/* New size preview */}
          <div className={`p-3 rounded-lg border ${
            isSizeChanged
              ? "bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600"
              : "bg-slate-100 dark:bg-slate-700/50 border-slate-300 dark:border-slate-600"
          }`}>
            <div className="flex items-center justify-between mb-1">
              <span className="text-sm text-slate-500 dark:text-slate-400">New size:</span>
              <span className="text-slate-900 dark:text-white font-medium">{finalWidth} × {finalHeight} stitches</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{previewDescription}</p>
          </div>
        </div>

        {/* Footer */}
        <div className="flex gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-700">
          <button
            onClick={onClose}
            className="flex-1 py-2 px-4 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600"
          >
            Cancel
          </button>
          <button
            onClick={handleApply}
            disabled={!isSizeChanged}
            className="flex-1 py-2 px-4 bg-rose-900 text-white rounded-lg hover:bg-rose-950 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Apply
          </button>
        </div>
      </div>
    </Modal>
  );
}
