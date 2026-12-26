"use client";

import React, { useRef, useEffect, useCallback, useState, useMemo } from "react";
import { FlipHorizontal, FlipHorizontal2, FlipVertical2 } from "lucide-react";
import { useEditorStore } from "@/lib/store";
import { getDmcColorByNumber } from "@/lib/dmc-pearl-cotton";
import { describeSquare, moveSquare, panToShow, stepFor, type Square } from "@/lib/canvas-cursor";
import { SYMBOLS, hexLuminance } from "@/lib/symbols";
import { isPointInSelection, getSelectionBounds } from "@/lib/color-utils";
import { mirroredCells, mirrorFrame, rectangleCells } from "@/lib/mirror-draw";
import { useToast } from "@/components/Toast";
import {
  armsPointerDrag,
  shouldContinueDrag,
  resolveFillColor,
} from "@/lib/editor-tools";

/**
 * Is this pending overlay one that is placed, dragged and confirmed with Done
 * (a shape, text or an imported image), as opposed to a paste, which commits
 * on the first click?
 */
function isPlaceable(p: { isShape?: boolean; isText?: boolean; isImage?: boolean } | null | undefined): boolean {
  return !!p && !!(p.isShape || p.isText || p.isImage);
}

interface PixelCanvasProps {
  pendingText?: {
    pixels: (string | null)[][];
    width: number;
    height: number;
    isShape?: boolean;
    basePixels?: boolean[][];
    dmcNumber?: string;
    scale?: number;
    placedPosition?: { x: number; y: number };
    isText?: boolean;
    textOptions?: {
      text: string;
      fontFamily: string;
      heightInStitches: number;
      bold: boolean;
      italic: boolean;
      letterSpacing: number;
      borderEnabled: boolean;
      borderWidth: number;
      borderPadding: number;
    };
    isPaste?: boolean;
    isImage?: boolean;
    // A saved design placed as a layer: placed exactly like an image.
    isDesign?: boolean;
    // A chart comes in whole sizes, so − and + run out. Left out, they don't.
    stepsLeft?: { smaller: boolean; larger: boolean };
  } | null;
  onTextPlaced?: (x: number, y: number) => void;
  onCancelTextPlacement?: () => void;
  onResizePendingShape?: (delta: number) => void;
  onFlipPendingHorizontal?: () => void;
  onFlipPendingVertical?: () => void;
  onConfirmPlacement?: () => void;
  onShowColors?: () => void; // Mobile: open color drawer when current color tapped
  /**
   * The round-ornament guide: the true circle, and the bare stitches under it
   * (rim gaps pink, holes amber). See src/lib/round-canvas.ts.
   */
  roundGuide?: {
    diameter: number;
    rimGaps: readonly { x: number; y: number }[];
    holes: readonly { x: number; y: number }[];
  } | null;
  /**
   * The outline of the finished piece (src/lib/canvas-shapes.ts): what is
   * outside it is dimmed, and bare stitches are marked as for a round one.
   */
  shapeGuide?: {
    outline: readonly { x: number; y: number }[];
    outside: readonly { x: number; y: number; width: number }[];
    edgeGaps: readonly { x: number; y: number }[];
    holes: readonly { x: number; y: number }[];
  } | null;
  /** A picture drawn under the stitches, to trace. Sizes are in stitches. */
  underlay?: {
    image: CanvasImageSource;
    x: number;
    y: number;
    width: number;
    height: number;
    opacity: number;
    /** Drawn over the stitches instead, while it is being positioned. */
    onTop?: boolean;
  } | null;
  /** Stitches to ring, e.g. the ones a tool is about to change. */
  marks?: readonly { x: number; y: number }[] | null;
  /** Floating UI drawn over the canvas area, hidden while placing. */
  overlay?: React.ReactNode;
}

export default function PixelCanvas({
  pendingText,
  onTextPlaced,
  onCancelTextPlacement,
  onResizePendingShape,
  onFlipPendingHorizontal,
  onFlipPendingVertical,
  onConfirmPlacement,
  onShowColors,
  roundGuide,
  shapeGuide,
  underlay,
  marks,
  overlay,
}: PixelCanvasProps) {
  const { showToast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Use refs for isDrawing and lastPos to avoid React state async update issues
  // This ensures touch/mouse move events see the updated values immediately
  const isDrawingRef = useRef(false);
  const lastPosRef = useRef<{ x: number; y: number } | null>(null);
  const [textPlacementPos, setTextPlacementPos] = useState<{ x: number; y: number } | null>(null);
  const pinchRef = useRef<{
    initialDistance: number;
    initialZoom: number;
    initialPanX: number;
    initialPanY: number;
    initialMidpoint: { x: number; y: number };
    // Grid coordinate under the initial midpoint (for zoom-to-point)
    gridPointX: number;
    gridPointY: number;
  } | null>(null);

  // Pan tool: threshold for detecting pan gesture
  const PAN_THRESHOLD = 6; // pixels of screen movement before switching to pan
  const SCROLL_THRESHOLD = 12; // pixels of movement to detect scroll vs draw on touch
  const SCROLL_TIME_THRESHOLD = 150; // ms - fast movement suggests scroll
  const dragRef = useRef<{
    startScreenX: number;
    startScreenY: number;
    startGridCoords: { x: number; y: number };
    startPanX: number;
    startPanY: number;
    isPanning: boolean;
    startTime: number; // timestamp when touch/click started
  } | null>(null);

  // Touch drawing state - delayed commit to distinguish scroll from draw
  const touchDrawRef = useRef<{
    startScreenX: number;
    startScreenY: number;
    startGridCoords: { x: number; y: number };
    startTime: number;
    committed: boolean; // true once we've decided this is a draw, not scroll
  } | null>(null);

  // Move selection ref
  const moveRef = useRef<{ startX: number; startY: number } | null>(null);

  // The rectangle being dragged out. The ref is what ends the drag; the state
  // draws its preview. Nothing is stitched until the pointer lifts, so the
  // whole rectangle is one undo step.
  const rectangleRef = useRef<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null);
  const [rectangle, setRectangle] = useState<typeof rectangleRef.current>(null);

  // The square the keyboard is on, while it is the keyboard being used. A
  // click also focuses the canvas, and must not leave a cursor behind.
  const [cursor, setCursor] = useState<Square | null>(null);
  const lastCursor = useRef<Square | null>(null);
  const pointerFocus = useRef(false);

  // Shape drag ref for dragging placed shapes
  const shapeDragRef = useRef<{
    startScreenX: number;
    startScreenY: number;
    startPosition: { x: number; y: number };
    isDragging: boolean;
  } | null>(null);

  const {
    layers,
    activeLayerIndex,
    gridWidth,
    gridHeight,
    currentTool,
    currentColor,
    selection,
    zoom,
    panX,
    panY,
    showGrid,
    showSymbols,
    brushSize,
    eraserSize,
    setPixel,
    setBrushPixels,
    fillArea,
    drawRectangle,
    mirrorMode,
    setCurrentColor,
    startSelection,
    updateSelection,
    selectByColor,
    saveToHistory,
    setZoom,
    setPan,
    moveOffset,
    startMove,
    updateMoveOffset,
    commitMove,
    cancelMove,
    clearSelection,
  } = useEditorStore();

  const activeLayer = layers[activeLayerIndex];

  const cellSize = 20 * zoom;

  const mirror = useMemo(
    () => mirrorFrame(mirrorMode, gridWidth, gridHeight, selection),
    [mirrorMode, gridWidth, gridHeight, selection],
  );

  // Build a stable color → symbol map using a hash of the DMC number
  // This ensures symbols stay consistent regardless of layer/iteration order
  const colorSymbolMap = useMemo(() => {
    const map = new Map<string, string>();

    // Simple hash function for DMC number string
    const hashDmcNumber = (dmcNumber: string): number => {
      let hash = 0;
      for (let i = 0; i < dmcNumber.length; i++) {
        const char = dmcNumber.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert to 32bit integer
      }
      return Math.abs(hash);
    };

    for (const layer of layers) {
      for (const row of layer.grid) {
        for (const cell of row) {
          if (cell && !map.has(cell)) {
            const symbolIndex = hashDmcNumber(cell) % SYMBOLS.length;
            map.set(cell, SYMBOLS[symbolIndex]);
          }
        }
      }
    }
    return map;
  }, [layers]);

  // Draw canvas
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const width = gridWidth * cellSize;
    const height = gridHeight * cellSize;

    canvas.width = width;
    canvas.height = height;

    // Clear
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, width, height);

    const drawUnderlay = () => {
      if (!underlay) return;
      ctx.globalAlpha = underlay.opacity;
      ctx.drawImage(
        underlay.image,
        underlay.x * cellSize,
        underlay.y * cellSize,
        underlay.width * cellSize,
        underlay.height * cellSize
      );
      ctx.globalAlpha = 1;
    };
    if (!underlay?.onTop) drawUnderlay();

    // Draw all layers from bottom (index 0) to top
    for (let layerIndex = 0; layerIndex < layers.length; layerIndex++) {
      const layer = layers[layerIndex];
      if (!layer.visible) continue;

      ctx.globalAlpha = layer.opacity;

      // Draw pixels for this layer
      for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
          const dmcNumber = layer.grid[y]?.[x];
          if (dmcNumber) {
            const color = getDmcColorByNumber(dmcNumber);
            if (color) {
              ctx.fillStyle = color.hex;
              ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
            }
          }
        }
      }

      ctx.globalAlpha = 1;
    }

    if (underlay?.onTop) drawUnderlay();

    // Draw symbols on colored cells (composite view)
    if (showSymbols && cellSize >= 10) {
      const fontSize = Math.max(6, Math.round(cellSize * 0.6));
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Build composite grid for symbol display
      const compositeGrid: (string | null)[][] = Array.from({ length: gridHeight }, () =>
        Array(gridWidth).fill(null)
      );
      for (const layer of layers) {
        if (!layer.visible) continue;
        for (let y = 0; y < gridHeight; y++) {
          for (let x = 0; x < gridWidth; x++) {
            const dmcNumber = layer.grid[y]?.[x];
            if (dmcNumber) {
              compositeGrid[y][x] = dmcNumber;
            }
          }
        }
      }

      for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
          const dmcNumber = compositeGrid[y][x];
          if (dmcNumber) {
            const symbol = colorSymbolMap.get(dmcNumber);
            if (symbol) {
              const color = getDmcColorByNumber(dmcNumber);
              const lum = color ? hexLuminance(color.hex) : 0.5;
              // 0.2 keeps every thread in the palette at 3:1 or better
              ctx.fillStyle = lum > 0.2 ? "rgba(0,0,0,0.7)" : "rgba(255,255,255,0.85)";
              ctx.fillText(
                symbol,
                x * cellSize + cellSize / 2,
                y * cellSize + cellSize / 2
              );
            }
          }
        }
      }
    }

    // The rectangle being dragged out, with its reflections
    if (rectangle) {
      ctx.fillStyle = currentColor?.hex ?? "transparent";
      for (const c of mirroredCells(rectangleCells(rectangle.from, rectangle.to), mirror, gridWidth, gridHeight)) {
        ctx.fillRect(c.x * cellSize, c.y * cellSize, cellSize, cellSize);
      }
    }

    // Everything outside the finished piece, dimmed
    if (shapeGuide) {
      ctx.fillStyle = "rgba(15, 23, 42, 0.4)";
      for (const run of shapeGuide.outside) {
        ctx.fillRect(run.x * cellSize, run.y * cellSize, run.width * cellSize, cellSize);
      }
    }

    // Draw grid
    if (showGrid && zoom >= 0.5) {
      ctx.strokeStyle = "rgba(0, 0, 0, 0.1)";
      ctx.lineWidth = 1;

      for (let x = 0; x <= gridWidth; x++) {
        ctx.beginPath();
        ctx.moveTo(x * cellSize, 0);
        ctx.lineTo(x * cellSize, height);
        ctx.stroke();
      }

      for (let y = 0; y <= gridHeight; y++) {
        ctx.beginPath();
        ctx.moveTo(0, y * cellSize);
        ctx.lineTo(width, y * cellSize);
        ctx.stroke();
      }

      // Draw heavier lines every 10 cells
      ctx.strokeStyle = "rgba(0, 0, 0, 0.3)";
      ctx.lineWidth = 2;

      for (let x = 0; x <= gridWidth; x += 10) {
        ctx.beginPath();
        ctx.moveTo(x * cellSize, 0);
        ctx.lineTo(x * cellSize, height);
        ctx.stroke();
      }

      for (let y = 0; y <= gridHeight; y += 10) {
        ctx.beginPath();
        ctx.moveTo(0, y * cellSize);
        ctx.lineTo(width, y * cellSize);
        ctx.stroke();
      }
    }

    // Round-ornament guide, or the outline of another finished piece: the bare
    // stitches it covers, then its edge.
    const guide = shapeGuide ?? roundGuide;
    if (guide) {
      ctx.fillStyle = "rgba(236, 72, 153, 0.8)";
      for (const c of "rimGaps" in guide ? guide.rimGaps : guide.edgeGaps) {
        ctx.fillRect(c.x * cellSize, c.y * cellSize, cellSize, cellSize);
      }
      ctx.fillStyle = "rgba(245, 158, 11, 0.9)";
      for (const c of guide.holes) {
        ctx.fillRect(c.x * cellSize, c.y * cellSize, cellSize, cellSize);
      }
      ctx.strokeStyle = "rgba(2, 132, 199, 0.95)";
      ctx.lineWidth = Math.max(1.5, cellSize * 0.12);
      ctx.setLineDash([]);
      ctx.beginPath();
      if ("rimGaps" in guide) {
        ctx.arc(
          (gridWidth / 2) * cellSize,
          (gridHeight / 2) * cellSize,
          (guide.diameter / 2) * cellSize,
          0,
          Math.PI * 2
        );
      } else {
        for (const p of guide.outline) ctx.lineTo(p.x * cellSize, p.y * cellSize);
        ctx.closePath();
      }
      ctx.stroke();
    }

    // Mirror lines: dark dashes on white, so they show on any color
    if (mirror) {
      const across = ((mirror.minX + mirror.maxX + 1) / 2) * cellSize;
      const down = ((mirror.minY + mirror.maxY + 1) / 2) * cellSize;
      ctx.beginPath();
      if (mirror.mode !== "top-bottom") {
        ctx.moveTo(across, mirror.minY * cellSize);
        ctx.lineTo(across, (mirror.maxY + 1) * cellSize);
      }
      if (mirror.mode !== "left-right") {
        ctx.moveTo(mirror.minX * cellSize, down);
        ctx.lineTo((mirror.maxX + 1) * cellSize, down);
      }
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = "rgb(15, 23, 42)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // White inside pink, so a ring shows on any color
    if (marks) {
      const line = Math.max(1, cellSize * 0.12);
      const inset = Math.max(1.5, cellSize * 0.3);
      for (const [color, by, thick] of [["#db2777", 0, line * 2], ["#ffffff", line, line]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = thick;
        for (const m of marks) {
          ctx.strokeRect(m.x * cellSize - inset + by, m.y * cellSize - inset + by, cellSize + (inset - by) * 2, cellSize + (inset - by) * 2);
        }
      }
    }

    // Draw selection
    if (selection) {
      ctx.fillStyle = "rgba(99, 102, 241, 0.3)";
      ctx.strokeStyle = "rgba(99, 102, 241, 0.8)";
      ctx.lineWidth = 2;

      for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
          if (selection[y]?.[x]) {
            ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
          }
        }
      }

      // Draw move preview if moving selection
      if (moveOffset && (moveOffset.x !== 0 || moveOffset.y !== 0) && activeLayer) {
        ctx.globalAlpha = 0.6;
        for (let y = 0; y < gridHeight; y++) {
          for (let x = 0; x < gridWidth; x++) {
            if (selection[y]?.[x]) {
              const dmcNumber = activeLayer.grid[y]?.[x];
              if (dmcNumber) {
                const color = getDmcColorByNumber(dmcNumber);
                if (color) {
                  ctx.fillStyle = color.hex;
                  const newX = x + moveOffset.x;
                  const newY = y + moveOffset.y;
                  if (newX >= 0 && newX < gridWidth && newY >= 0 && newY < gridHeight) {
                    ctx.fillRect(newX * cellSize, newY * cellSize, cellSize, cellSize);
                  }
                }
              }
            }
          }
        }
        ctx.globalAlpha = 1;

        // Draw center snap lines when selection is centered
        const bounds = getSelectionBounds(selection);
        if (bounds) {
          const newMinX = bounds.minX + moveOffset.x;
          const newMinY = bounds.minY + moveOffset.y;
          const newMaxX = bounds.maxX + moveOffset.x;
          const newMaxY = bounds.maxY + moveOffset.y;
          const selWidth = newMaxX - newMinX + 1;
          const selHeight = newMaxY - newMinY + 1;

          // Check if horizontally centered
          const expectedCenterX = Math.floor((gridWidth - selWidth) / 2);
          const isCenteredH = newMinX === expectedCenterX;

          // Check if vertically centered
          const expectedCenterY = Math.floor((gridHeight - selHeight) / 2);
          const isCenteredV = newMinY === expectedCenterY;

          ctx.lineWidth = 2;
          ctx.setLineDash([4, 4]);

          // Draw vertical center line (when horizontally centered)
          if (isCenteredH) {
            ctx.strokeStyle = "rgba(34, 197, 94, 0.9)"; // Green
            ctx.beginPath();
            ctx.moveTo((gridWidth / 2) * cellSize, 0);
            ctx.lineTo((gridWidth / 2) * cellSize, height);
            ctx.stroke();
          }

          // Draw horizontal center line (when vertically centered)
          if (isCenteredV) {
            ctx.strokeStyle = "rgba(34, 197, 94, 0.9)"; // Green
            ctx.beginPath();
            ctx.moveTo(0, (gridHeight / 2) * cellSize);
            ctx.lineTo(width, (gridHeight / 2) * cellSize);
            ctx.stroke();
          }

          ctx.setLineDash([]);
        }
      }
    }

    // Draw pending text overlay
    // For placed shapes, use placedPosition; otherwise use mouse position (textPlacementPos)
    const overlayPos = pendingText?.placedPosition || textPlacementPos;
    if (pendingText && overlayPos) {
      ctx.globalAlpha = 0.7;
      for (let py = 0; py < pendingText.height; py++) {
        for (let px = 0; px < pendingText.width; px++) {
          const dmcNum = pendingText.pixels[py]?.[px];
          if (dmcNum) {
            const color = getDmcColorByNumber(dmcNum);
            if (color) {
              ctx.fillStyle = color.hex;
              ctx.fillRect(
                (overlayPos.x + px) * cellSize,
                (overlayPos.y + py) * cellSize,
                cellSize,
                cellSize
              );
            }
          }
        }
      }
      ctx.globalAlpha = 1;

      // Draw bounding box
      ctx.strokeStyle = "rgba(59, 130, 246, 0.8)";
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(
        overlayPos.x * cellSize,
        overlayPos.y * cellSize,
        pendingText.width * cellSize,
        pendingText.height * cellSize
      );
      ctx.setLineDash([]);
    }
  }, [layers, activeLayer, gridWidth, gridHeight, cellSize, showGrid, showSymbols, colorSymbolMap, selection, underlay, marks, zoom, pendingText, textPlacementPos, moveOffset, roundGuide, shapeGuide, mirror, rectangle, currentColor]);

  useEffect(() => {
    draw();
  }, [draw]);

  // Handle escape key to cancel text placement or move operation
  // Handle enter key to confirm shape placement
  // Handle arrow keys to pan the canvas
  const PAN_ARROW_STEP = 50; // pixels to pan per arrow key press

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Drop a rectangle that is still being dragged out
        if (rectangleRef.current) {
          rectangleRef.current = null;
          setRectangle(null);
          return;
        }
        // Cancel move operation
        if (moveRef.current) {
          cancelMove();
          moveRef.current = null;
          return;
        }
        // Cancel text placement
        if (pendingText && onCancelTextPlacement) {
          onCancelTextPlacement();
          setTextPlacementPos(null);
        }
      } else if (e.key === "Enter") {
        // Confirm shape or text placement
        if (isPlaceable(pendingText) && pendingText?.placedPosition && onConfirmPlacement) {
          onConfirmPlacement();
        }
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
        // Don't pan if user is typing in an input
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
        e.preventDefault();
        const step = e.shiftKey ? PAN_ARROW_STEP * 3 : PAN_ARROW_STEP;
        if (e.key === "ArrowLeft") setPan(panX + step, panY);
        else if (e.key === "ArrowRight") setPan(panX - step, panY);
        else if (e.key === "ArrowUp") setPan(panX, panY + step);
        else if (e.key === "ArrowDown") setPan(panX, panY - step);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pendingText, onCancelTextPlacement, cancelMove, onConfirmPlacement, panX, panY, setPan]);

  // Get grid coordinates from mouse or touch event
  const getGridCoords = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const x = Math.floor(((clientX - rect.left) * scaleX) / cellSize);
    const y = Math.floor(((clientY - rect.top) * scaleY) / cellSize);

    if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) return null;

    return { x, y };
  }, [cellSize, gridWidth, gridHeight]);

  const getMouseCoords = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    return getGridCoords(e.clientX, e.clientY);
  }, [getGridCoords]);

  const getTouchCoords = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 0) return null;
    const touch = e.touches[0];
    return getGridCoords(touch.clientX, touch.clientY);
  }, [getGridCoords]);

  // Shared drawing logic for mouse and touch
  const handleDrawStart = useCallback((coords: { x: number; y: number }, screenX?: number, screenY?: number) => {
    // Pan tool: always pan, never draw
    if (currentTool === "pan" && screenX !== undefined && screenY !== undefined) {
      dragRef.current = {
        startScreenX: screenX,
        startScreenY: screenY,
        startGridCoords: coords,
        startPanX: panX,
        startPanY: panY,
        isPanning: true, // Start panning immediately
        startTime: Date.now(),
      };
      return;
    }

    // Only drag tools arm the pointer-drag state. A click-once tool that left
    // `isDrawing` set and an anchor behind is what let a later eraser movement
    // erase a whole line with no button pressed — see src/lib/editor-tools.ts.
    if (armsPointerDrag(currentTool)) {
      isDrawingRef.current = true;
      lastPosRef.current = coords;
    } else {
      isDrawingRef.current = false;
      lastPosRef.current = null;
    }

    if (currentTool === "pencil") {
      saveToHistory();
      setPixel(coords.x, coords.y, currentColor?.dmcNumber || null);
    } else if (currentTool === "brush") {
      saveToHistory();
      setBrushPixels(coords.x, coords.y, currentColor?.dmcNumber || null);
    } else if (currentTool === "eraser") {
      saveToHistory();
      setBrushPixels(coords.x, coords.y, null, eraserSize);
    } else if (currentTool === "fill") {
      // Never infer "flood this region with nothing" from a missing colour.
      const { color, allowed } = resolveFillColor(currentColor?.dmcNumber ?? null);
      if (allowed) {
        fillArea(coords.x, coords.y, color);
      } else {
        // Silently doing nothing on a button press reads as a broken tool.
        showToast("Pick a color before using the fill tool.", "error");
      }
    } else if (currentTool === "rectangle") {
      if (!resolveFillColor(currentColor?.dmcNumber).allowed) {
        showToast("Pick a color before using the rectangle tool.", "error");
      } else if (activeLayer && !activeLayer.locked) {
        rectangleRef.current = { from: coords, to: coords };
        setRectangle(rectangleRef.current);
      }
    } else if (currentTool === "eyedropper") {
      // Sample from the composite of all visible layers
      let sampledColor: string | null = null;
      for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i];
        if (layer.visible && layer.grid[coords.y]?.[coords.x]) {
          sampledColor = layer.grid[coords.y][coords.x];
          break;
        }
      }
      if (sampledColor) {
        const color = getDmcColorByNumber(sampledColor);
        if (color) {
          setCurrentColor(color);
          // Switch to pencil tool after picking a color
          useEditorStore.getState().setTool("pencil");
        }
      }
    } else if (currentTool === "select") {
      // Check if clicking inside existing selection to move it
      if (selection && isPointInSelection(coords.x, coords.y, selection)) {
        // Start move operation
        moveRef.current = { startX: coords.x, startY: coords.y };
        startMove(coords.x, coords.y);
      } else if (selection) {
        // Clicking outside existing selection - clear it
        clearSelection();
      } else {
        // No existing selection - create new selection
        startSelection(coords.x, coords.y);
      }
    } else if (currentTool === "magicWand") {
      selectByColor(coords.x, coords.y);
    }
  }, [currentTool, currentColor, eraserSize, layers, activeLayer, saveToHistory, setPixel, setBrushPixels, fillArea, setCurrentColor, startSelection, selectByColor, selection, startMove, clearSelection, panX, panY, showToast]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const coords = getMouseCoords(e);
    if (!coords) return;

    // Handle shape dragging - if shape is already placed, start drag
    if (isPlaceable(pendingText) && pendingText?.placedPosition) {
      // Check if clicking within the shape/text bounds
      const shapeMinX = pendingText.placedPosition.x;
      const shapeMaxX = pendingText.placedPosition.x + pendingText.width;
      const shapeMinY = pendingText.placedPosition.y;
      const shapeMaxY = pendingText.placedPosition.y + pendingText.height;

      if (coords.x >= shapeMinX && coords.x < shapeMaxX &&
          coords.y >= shapeMinY && coords.y < shapeMaxY) {
        // Start dragging the placed shape/text
        shapeDragRef.current = {
          startScreenX: e.clientX,
          startScreenY: e.clientY,
          startPosition: { ...pendingText.placedPosition },
          isDragging: true,
        };
        return;
      }
    }

    // Handle text/shape placement mode
    if (pendingText && onTextPlaced) {
      onTextPlaced(coords.x, coords.y);
      // For shapes and text, keep the preview at the placed position (don't clear it)
      // For paste, clear the preview since it commits immediately
      if (isPlaceable(pendingText)) {
        setTextPlacementPos({ x: coords.x, y: coords.y });
      } else {
        setTextPlacementPos(null);
      }
      return;
    }

    handleDrawStart(coords, e.clientX, e.clientY);
  }, [getMouseCoords, handleDrawStart, pendingText, onTextPlaced]);

  const getTouchDistance = useCallback((t0: React.Touch, t1: React.Touch) => {
    const dx = t0.clientX - t1.clientX;
    const dy = t0.clientY - t1.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }, []);

  const getTouchMidpoint = useCallback((t0: React.Touch, t1: React.Touch) => ({
    x: (t0.clientX + t1.clientX) / 2,
    y: (t0.clientY + t1.clientY) / 2,
  }), []);

  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    // Two-finger gesture: pinch-to-zoom and pan
    if (e.touches.length >= 2) {
      // Cancel any pending touch draw
      touchDrawRef.current = null;
      rectangleRef.current = null;
      setRectangle(null);
      isDrawingRef.current = false;
      lastPosRef.current = null;

      const midpoint = getTouchMidpoint(e.touches[0], e.touches[1]);
      const canvas = canvasRef.current;

      // Calculate the grid coordinate under the pinch midpoint
      // This is what we want to keep fixed on screen as we zoom
      let gridPointX = gridWidth / 2;
      let gridPointY = gridHeight / 2;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        // Position relative to canvas in screen pixels
        const relX = midpoint.x - rect.left;
        const relY = midpoint.y - rect.top;
        // Convert to grid coordinates
        gridPointX = (relX / rect.width) * gridWidth;
        gridPointY = (relY / rect.height) * gridHeight;
      }

      pinchRef.current = {
        initialDistance: getTouchDistance(e.touches[0], e.touches[1]),
        initialZoom: zoom,
        initialPanX: panX,
        initialPanY: panY,
        initialMidpoint: midpoint,
        gridPointX,
        gridPointY,
      };
      return;
    }

    // Single touch: prepare for drawing but don't commit yet
    // Wait to see if this is a scroll gesture
    const coords = getTouchCoords(e);
    if (!coords) return;

    const touch = e.touches[0];

    // Handle shape/text dragging - if already placed, start drag
    if (isPlaceable(pendingText) && pendingText?.placedPosition) {
      // Check if touching within the shape/text bounds
      const shapeMinX = pendingText.placedPosition.x;
      const shapeMaxX = pendingText.placedPosition.x + pendingText.width;
      const shapeMinY = pendingText.placedPosition.y;
      const shapeMaxY = pendingText.placedPosition.y + pendingText.height;

      if (coords.x >= shapeMinX && coords.x < shapeMaxX &&
          coords.y >= shapeMinY && coords.y < shapeMaxY) {
        // Start dragging the placed shape/text
        shapeDragRef.current = {
          startScreenX: touch.clientX,
          startScreenY: touch.clientY,
          startPosition: { ...pendingText.placedPosition },
          isDragging: true,
        };
        return;
      }
    }

    // Handle text/shape placement mode
    if (pendingText && onTextPlaced) {
      onTextPlaced(coords.x, coords.y);
      // For shapes and text, keep the preview at the placed position (don't clear it)
      // For paste, clear the preview since it commits immediately
      if (isPlaceable(pendingText)) {
        setTextPlacementPos({ x: coords.x, y: coords.y });
      } else {
        setTextPlacementPos(null);
      }
      return;
    }

    // Pan tool: start panning immediately
    if (currentTool === "pan") {
      dragRef.current = {
        startScreenX: touch.clientX,
        startScreenY: touch.clientY,
        startGridCoords: coords,
        startPanX: panX,
        startPanY: panY,
        isPanning: true,
        startTime: Date.now(),
      };
      return;
    }

    // For drawing tools: store touch start but don't draw yet
    // Wait to distinguish scroll from draw intent
    touchDrawRef.current = {
      startScreenX: touch.clientX,
      startScreenY: touch.clientY,
      startGridCoords: coords,
      startTime: Date.now(),
      committed: false,
    };
  }, [getTouchCoords, getTouchDistance, getTouchMidpoint, pendingText, onTextPlaced, zoom, panX, panY, currentTool, gridWidth, gridHeight]);

  // Shared move logic for mouse and touch
  const handleDrawMove = useCallback((coords: { x: number; y: number }) => {
    // Gated on the TOOL as well as the flag: the tool can change between
    // pointer-down and pointer-move, and then the anchor belongs to a
    // different tool than the one about to paint from it.
    if (!shouldContinueDrag(currentTool, isDrawingRef.current)) return;

    const lastPos = lastPosRef.current;

    if (currentTool === "pencil") {
      // Draw line from last pos to current
      if (lastPos) {
        const dx = Math.abs(coords.x - lastPos.x);
        const dy = Math.abs(coords.y - lastPos.y);
        const sx = lastPos.x < coords.x ? 1 : -1;
        const sy = lastPos.y < coords.y ? 1 : -1;
        let err = dx - dy;

        let x = lastPos.x;
        let y = lastPos.y;

        while (true) {
          setPixel(x, y, currentColor?.dmcNumber || null);

          if (x === coords.x && y === coords.y) break;

          const e2 = 2 * err;
          if (e2 > -dy) {
            err -= dy;
            x += sx;
          }
          if (e2 < dx) {
            err += dx;
            y += sy;
          }
        }
      }
      lastPosRef.current = coords;
    } else if (currentTool === "brush") {
      // Draw with brush (multiple pixels at once)
      if (lastPos) {
        const dx = Math.abs(coords.x - lastPos.x);
        const dy = Math.abs(coords.y - lastPos.y);
        const sx = lastPos.x < coords.x ? 1 : -1;
        const sy = lastPos.y < coords.y ? 1 : -1;
        let err = dx - dy;

        let x = lastPos.x;
        let y = lastPos.y;

        while (true) {
          setBrushPixels(x, y, currentColor?.dmcNumber || null);

          if (x === coords.x && y === coords.y) break;

          const e2 = 2 * err;
          if (e2 > -dy) {
            err -= dy;
            x += sx;
          }
          if (e2 < dx) {
            err += dx;
            y += sy;
          }
        }
      }
      lastPosRef.current = coords;
    } else if (currentTool === "eraser") {
      if (lastPos) {
        const dx = Math.abs(coords.x - lastPos.x);
        const dy = Math.abs(coords.y - lastPos.y);
        const sx = lastPos.x < coords.x ? 1 : -1;
        const sy = lastPos.y < coords.y ? 1 : -1;
        let err = dx - dy;

        let x = lastPos.x;
        let y = lastPos.y;

        while (true) {
          setBrushPixels(x, y, null, eraserSize);

          if (x === coords.x && y === coords.y) break;

          const e2 = 2 * err;
          if (e2 > -dy) {
            err -= dy;
            x += sx;
          }
          if (e2 < dx) {
            err += dx;
            y += sy;
          }
        }
      }
      lastPosRef.current = coords;
    } else if (currentTool === "rectangle") {
      const now = rectangleRef.current;
      if (now && (now.to.x !== coords.x || now.to.y !== coords.y)) {
        rectangleRef.current = { from: now.from, to: coords };
        setRectangle(rectangleRef.current);
      }
    } else if (currentTool === "select") {
      // If moving selection, update offset; otherwise update selection rectangle
      if (moveRef.current) {
        updateMoveOffset(coords.x, coords.y);
      } else {
        updateSelection(coords.x, coords.y);
      }
    }
  }, [currentTool, currentColor, eraserSize, setPixel, setBrushPixels, updateSelection, updateMoveOffset]);

  // Update placed shape/text position during drag
  const updateShapePosition = useCallback((newX: number, newY: number) => {
    if (isPlaceable(pendingText) && pendingText?.placedPosition && onTextPlaced) {
      onTextPlaced(newX, newY);
    }
  }, [pendingText, onTextPlaced]);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const coords = getMouseCoords(e);

    // Handle shape/text dragging
    if (shapeDragRef.current?.isDragging && pendingText && isPlaceable(pendingText)) {
      const canvas = canvasRef.current;
      if (!canvas) return;

      // Calculate new position based on mouse movement
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;

      const dx = (e.clientX - shapeDragRef.current.startScreenX) * scaleX / cellSize;
      const dy = (e.clientY - shapeDragRef.current.startScreenY) * scaleY / cellSize;

      const newX = Math.round(shapeDragRef.current.startPosition.x + dx);
      const newY = Math.round(shapeDragRef.current.startPosition.y + dy);

      // Clamp to grid bounds
      const clampedX = Math.max(0, Math.min(gridWidth - pendingText.width, newX));
      const clampedY = Math.max(0, Math.min(gridHeight - pendingText.height, newY));

      updateShapePosition(clampedX, clampedY);
      return;
    }

    // Handle text placement mode - update position even when not drawing
    // But only if the shape hasn't been placed yet
    if (pendingText && coords && !pendingText.placedPosition) {
      setTextPlacementPos(coords);
      return;
    }

    // Handle pan tool drag
    if (dragRef.current && dragRef.current.isPanning) {
      const dx = e.clientX - dragRef.current.startScreenX;
      const dy = e.clientY - dragRef.current.startScreenY;
      setPan(dragRef.current.startPanX + dx, dragRef.current.startPanY + dy);
      return;
    }

    // Handle move selection
    if (moveRef.current && coords) {
      updateMoveOffset(coords.x, coords.y);
      return;
    }

    if (!isDrawingRef.current) return;
    if (!coords) return;
    handleDrawMove(coords);
  }, [getMouseCoords, handleDrawMove, pendingText, setPan, updateMoveOffset, updateShapePosition, cellSize, gridWidth, gridHeight]);

  const handleTouchMove = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    // Handle pinch-to-zoom and two-finger pan
    if (e.touches.length >= 2 && pinchRef.current) {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const newDistance = getTouchDistance(e.touches[0], e.touches[1]);
      const zoomScale = newDistance / pinchRef.current.initialDistance;
      const newZoom = Math.max(0.1, Math.min(10, pinchRef.current.initialZoom * zoomScale));
      const newCellSize = 20 * newZoom;

      // Current midpoint position on screen
      const newMidpoint = getTouchMidpoint(e.touches[0], e.touches[1]);

      // We want the grid point (gridPointX, gridPointY) to appear at newMidpoint
      // Canvas is centered in container, so we need to calculate where it would be
      // The container is translated by (panX, panY) and canvas is flex-centered inside

      // At the new zoom, the canvas size will be:
      const newCanvasWidth = gridWidth * newCellSize;
      const newCanvasHeight = gridHeight * newCellSize;

      // The grid point's position relative to canvas top-left:
      const gridPointCanvasX = pinchRef.current.gridPointX * newCellSize;
      const gridPointCanvasY = pinchRef.current.gridPointY * newCellSize;

      // We want: midpoint = containerCenter + newPan + (gridPointCanvas - canvasSize/2)
      // where containerCenter is the center of the container on screen

      // Using the initial state as reference:
      // At initial: midpoint was at initialPan with canvas centered
      // The container center relative to viewport depends on the layout

      // Simpler approach: calculate relative to initial state
      // At initial zoom, the grid point was at a certain screen position
      // At new zoom, we want it at newMidpoint

      // Finger movement
      const fingerDx = newMidpoint.x - pinchRef.current.initialMidpoint.x;
      const fingerDy = newMidpoint.y - pinchRef.current.initialMidpoint.y;

      // Position shift due to zoom change (grid point moves relative to canvas center)
      const initialCellSize = 20 * pinchRef.current.initialZoom;
      const gridPointInitialX = pinchRef.current.gridPointX * initialCellSize;
      const gridPointInitialY = pinchRef.current.gridPointY * initialCellSize;
      const initialCanvasWidth = gridWidth * initialCellSize;
      const initialCanvasHeight = gridHeight * initialCellSize;

      // Grid point offset from canvas center (initial)
      const offsetFromCenterInitialX = gridPointInitialX - initialCanvasWidth / 2;
      const offsetFromCenterInitialY = gridPointInitialY - initialCanvasHeight / 2;

      // Grid point offset from canvas center (new zoom)
      const offsetFromCenterNewX = gridPointCanvasX - newCanvasWidth / 2;
      const offsetFromCenterNewY = gridPointCanvasY - newCanvasHeight / 2;

      // The grid point moved by this much relative to canvas center
      const zoomShiftX = offsetFromCenterNewX - offsetFromCenterInitialX;
      const zoomShiftY = offsetFromCenterNewY - offsetFromCenterInitialY;

      // To keep the grid point at the finger midpoint:
      // newPan = initialPan + fingerMovement - zoomShift
      const newPanX = pinchRef.current.initialPanX + fingerDx - zoomShiftX;
      const newPanY = pinchRef.current.initialPanY + fingerDy - zoomShiftY;

      setZoom(newZoom);
      setPan(newPanX, newPanY);
      return;
    }

    // Handle shape/text dragging (single finger)
    if (shapeDragRef.current?.isDragging && pendingText && isPlaceable(pendingText) && e.touches.length === 1) {
      const touch = e.touches[0];
      const canvas = canvasRef.current;
      if (!canvas) return;

      // Calculate new position based on touch movement
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;

      const dx = (touch.clientX - shapeDragRef.current.startScreenX) * scaleX / cellSize;
      const dy = (touch.clientY - shapeDragRef.current.startScreenY) * scaleY / cellSize;

      const newX = Math.round(shapeDragRef.current.startPosition.x + dx);
      const newY = Math.round(shapeDragRef.current.startPosition.y + dy);

      // Clamp to grid bounds
      const clampedX = Math.max(0, Math.min(gridWidth - pendingText.width, newX));
      const clampedY = Math.max(0, Math.min(gridHeight - pendingText.height, newY));

      updateShapePosition(clampedX, clampedY);
      return;
    }

    // Handle pan tool drag (single finger)
    if (dragRef.current && dragRef.current.isPanning && e.touches.length === 1) {
      const touch = e.touches[0];
      const dx = touch.clientX - dragRef.current.startScreenX;
      const dy = touch.clientY - dragRef.current.startScreenY;
      setPan(dragRef.current.startPanX + dx, dragRef.current.startPanY + dy);
      return;
    }

    // Handle pending touch draw - detect scroll vs draw intent
    if (touchDrawRef.current && !touchDrawRef.current.committed && e.touches.length === 1) {
      const touch = e.touches[0];
      const dx = touch.clientX - touchDrawRef.current.startScreenX;
      const dy = touch.clientY - touchDrawRef.current.startScreenY;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const elapsed = Date.now() - touchDrawRef.current.startTime;

      // If moved quickly and far, it's a scroll gesture - pan instead
      if (distance > SCROLL_THRESHOLD && elapsed < SCROLL_TIME_THRESHOLD) {
        // Convert to pan mode
        dragRef.current = {
          startScreenX: touchDrawRef.current.startScreenX,
          startScreenY: touchDrawRef.current.startScreenY,
          startGridCoords: touchDrawRef.current.startGridCoords,
          startPanX: panX,
          startPanY: panY,
          isPanning: true,
          startTime: touchDrawRef.current.startTime,
        };
        touchDrawRef.current = null;

        // Apply the pan that's already happened
        setPan(panX + dx, panY + dy);
        return;
      }

      // If moved but slowly, or after initial delay - commit to drawing
      if (distance > 3 || elapsed > SCROLL_TIME_THRESHOLD) {
        touchDrawRef.current.committed = true;

        // Now actually start drawing from the original position
        handleDrawStart(touchDrawRef.current.startGridCoords);

        // And draw to current position
        const coords = getTouchCoords(e);
        if (coords) {
          handleDrawMove(coords);
        }
        return;
      }

      // Still waiting to determine intent
      return;
    }

    // Handle move selection
    if (moveRef.current) {
      const coords = getTouchCoords(e);
      if (coords) {
        updateMoveOffset(coords.x, coords.y);
      }
      return;
    }

    if (!isDrawingRef.current) return;
    const coords = getTouchCoords(e);
    if (!coords) return;
    handleDrawMove(coords);
  }, [getTouchCoords, getTouchDistance, getTouchMidpoint, handleDrawMove, handleDrawStart, setZoom, setPan, updateMoveOffset, panX, panY, pendingText, updateShapePosition, cellSize, gridWidth, gridHeight]);

  const handleDrawEnd = useCallback(() => {
    isDrawingRef.current = false;
    lastPosRef.current = null;
    const drawn = rectangleRef.current;
    if (!drawn) return;
    rectangleRef.current = null;
    setRectangle(null);
    // Not if the tool was changed by a shortcut while it was being dragged.
    if (currentTool === "rectangle" && currentColor) {
      drawRectangle(drawn.from.x, drawn.from.y, drawn.to.x, drawn.to.y, currentColor.dmcNumber, true);
    }
  }, [currentTool, currentColor, drawRectangle]);

  // A rectangle is often dragged past the edge, or under the bar at the top,
  // and let go there. The canvas never hears of that.
  useEffect(() => {
    if (!rectangle) return;
    window.addEventListener("mouseup", handleDrawEnd);
    return () => window.removeEventListener("mouseup", handleDrawEnd);
  }, [rectangle, handleDrawEnd]);

  const handleMouseUp = useCallback((_e: React.MouseEvent<HTMLCanvasElement>) => {
    // Every path out of here clears the drag state. Returning early with
    // `isDrawing` still true is what left a stale anchor for the next tool to
    // paint a line from.
    // Handle shape drag end
    if (shapeDragRef.current) {
      shapeDragRef.current = null;
      handleDrawEnd();
      return;
    }

    // Handle move selection end
    if (moveRef.current) {
      commitMove();
      moveRef.current = null;
      handleDrawEnd();
      return;
    }

    // Handle pan tool drag end
    if (dragRef.current) {
      dragRef.current = null;
      handleDrawEnd();
      return;
    }

    handleDrawEnd();
  }, [handleDrawEnd, commitMove]);

  // ---- Keyboard ----------------------------------------------------------------
  // Arrows move the cursor, Space or Enter uses the tool there, and Shift with
  // an arrow draws as it goes. A tool that is dragged starts with one press and
  // ends with the next.

  const showCursor = (at: Square) => {
    lastCursor.current = at;
    setCursor(at);
    const pane = containerRef.current;
    if (!pane) return;
    const { clientWidth: w, clientHeight: h } = pane;
    // Clear of the bar at the top, and of the one along the bottom.
    const margin = Math.min(24, w / 4);
    const next = panToShow(at, { x: panX, y: panY }, { width: gridWidth, height: gridHeight }, cellSize, {
      left: margin - w / 2,
      right: w / 2 - margin,
      top: Math.min(64, h / 4) - h / 2,
      bottom: h / 2 - Math.min(pendingText ? 88 : 64, h / 4),
    });
    if (next.x !== panX || next.y !== panY) setPan(next.x, next.y);
  };

  /** Let go of whatever the keyboard is holding, without finishing it. */
  const dropKeyboardDrag = () => {
    rectangleRef.current = null;
    setRectangle(null);
    if (moveRef.current) {
      cancelMove();
      moveRef.current = null;
    }
    handleDrawEnd();
  };

  const applyToolAt = (at: Square) => {
    if (pendingText) {
      if (!onTextPlaced) return;
      onTextPlaced(at.x, at.y);
      setTextPlacementPos(isPlaceable(pendingText) ? at : null);
    } else if (moveRef.current) {
      commitMove();
      moveRef.current = null;
      handleDrawEnd();
    } else if (isDrawingRef.current) {
      handleDrawEnd();
    } else {
      const hadSelection = currentTool === "select" && !!selection;
      handleDrawStart(at);
      const holds = rectangleRef.current || moveRef.current || (currentTool === "select" && !hadSelection);
      if (!holds) handleDrawEnd();
    }
  };

  const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Clicked, so there is no cursor yet: the arrows still slide the canvas.
    if (!cursor) return;
    const next = moveSquare(cursor, e.key, gridWidth, gridHeight);
    if (next) {
      e.preventDefault();
      e.stopPropagation();
      const placed = isPlaceable(pendingText) ? pendingText?.placedPosition : null;
      const step = stepFor(e.key);
      if (pendingText && placed && step) {
        const to = {
          x: Math.max(0, Math.min(gridWidth - pendingText.width, placed.x + step[0])),
          y: Math.max(0, Math.min(gridHeight - pendingText.height, placed.y + step[1])),
        };
        updateShapePosition(to.x, to.y);
        showCursor(to);
        return;
      }
      if (pendingText) {
        if (!placed) setTextPlacementPos(next);
      } else if (rectangleRef.current || moveRef.current || currentTool === "select") {
        handleDrawMove(next);
      } else if (e.shiftKey && (currentTool === "pencil" || currentTool === "brush" || currentTool === "eraser")) {
        if (!isDrawingRef.current) handleDrawStart(cursor);
        handleDrawMove(next);
      } else if (isDrawingRef.current) {
        handleDrawEnd();
      }
      showCursor(next);
    } else if (e.key === " " || (e.key === "Enter" && !pendingText?.placedPosition)) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) applyToolAt(cursor);
    } else if (e.key === "Escape" && (rectangleRef.current || moveRef.current)) {
      e.stopPropagation();
      dropKeyboardDrag();
    }
  };

  const handleCanvasKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    // Letting go of Shift ends the line, so it is one step to undo.
    if (e.key === "Shift" && cursor && isDrawingRef.current && currentTool !== "select" && !rectangleRef.current) handleDrawEnd();
  };

  const handleCanvasFocus = () => {
    if (pointerFocus.current) return;
    const at = pendingText?.placedPosition ?? lastCursor.current;
    showCursor({
      x: Math.min(gridWidth - 1, at?.x ?? Math.floor(gridWidth / 2)),
      y: Math.min(gridHeight - 1, at?.y ?? Math.floor(gridHeight / 2)),
    });
  };

  const handleCanvasBlur = () => {
    pointerFocus.current = false;
    if (!cursor) return;
    dropKeyboardDrag();
    setCursor(null);
  };

  /** The pointer took over: leave nothing the keyboard was holding. */
  const handleCanvasPointerDown = () => {
    pointerFocus.current = true;
    if (!cursor) return;
    dropKeyboardDrag();
    setCursor(null);
  };

  // Something from a dialog is waiting for a spot: someone who got here by
  // keyboard is taken to the canvas to choose it.
  const hasPending = !!pendingText;
  useEffect(() => {
    if (!hasPending) return;
    const timer = setTimeout(() => {
      if (document.activeElement?.matches(":focus-visible")) canvasRef.current?.focus({ preventScroll: true });
    });
    return () => clearTimeout(timer);
  }, [hasPending]);

  const cursorText = !cursor
    ? ""
    : pendingText?.placedPosition
    ? `At row ${pendingText.placedPosition.y + 1}, column ${pendingText.placedPosition.x + 1}. Enter finishes.`
    : rectangle
    ? `Rectangle ${Math.abs(rectangle.to.x - rectangle.from.x) + 1} by ${Math.abs(rectangle.to.y - rectangle.from.y) + 1}. ${describeSquare(layers, cursor)}`
    : describeSquare(layers, cursor);

  const handleTouchEnd = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    e.preventDefault();

    // If we were in a pinch gesture, clean up when fingers lift
    if (pinchRef.current) {
      if (e.touches.length < 2) {
        pinchRef.current = null;
      }
      return;
    }

    // Handle shape drag end
    if (shapeDragRef.current) {
      shapeDragRef.current = null;
      return;
    }

    // Handle pending touch draw that wasn't committed
    // This is a tap - draw a single pixel at the start position
    if (touchDrawRef.current && !touchDrawRef.current.committed) {
      const elapsed = Date.now() - touchDrawRef.current.startTime;
      // Only draw if it was a quick tap (not a held touch that we're still deciding on)
      if (elapsed < 300) {
        handleDrawStart(touchDrawRef.current.startGridCoords);
        handleDrawEnd();
      }
      touchDrawRef.current = null;
      return;
    }

    // Clean up committed touch draw
    if (touchDrawRef.current) {
      touchDrawRef.current = null;
    }

    // Handle move selection end
    if (moveRef.current) {
      commitMove();
      moveRef.current = null;
      return;
    }

    // Handle pan tool drag end
    if (dragRef.current) {
      dragRef.current = null;
      return;
    }

    handleDrawEnd();
  }, [commitMove, handleDrawStart, handleDrawEnd]);

  const handleMouseLeave = useCallback(() => {
    dragRef.current = null;
    shapeDragRef.current = null;
    // It goes on when the pointer comes back, and ends where it is let go.
    if (rectangleRef.current) return;
    isDrawingRef.current = false;
    lastPosRef.current = null;
  }, []);

  // Fires when the browser cancels an in-progress touch (e.g. system gesture,
  // pull-to-refresh, alert). Drop every gesture-state ref so the next touch
  // starts clean — leaving stale state would silently break the next tap/draw.
  const handleTouchCancel = useCallback(() => {
    pinchRef.current = null;
    dragRef.current = null;
    shapeDragRef.current = null;
    touchDrawRef.current = null;
    moveRef.current = null;
    isDrawingRef.current = false;
    lastPosRef.current = null;
    rectangleRef.current = null;
    setRectangle(null);
  }, []);

  const handleWheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;

    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    const newZoom = Math.max(0.1, Math.min(10, zoom * delta));
    const scale = newZoom / zoom;

    // Zoom toward cursor: keep the point under the cursor fixed on screen
    const rect = canvas.getBoundingClientRect();
    const cursorFromCenterX = e.clientX - rect.left - rect.width / 2;
    const cursorFromCenterY = e.clientY - rect.top - rect.height / 2;

    setZoom(newZoom);
    setPan(
      panX - (scale - 1) * cursorFromCenterX,
      panY - (scale - 1) * cursorFromCenterY
    );
  }, [zoom, panX, panY, setZoom, setPan]);

  // Not onWheel: React listens for it passively, so a trackpad pinch would zoom
  // the browser's page along with the canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    canvas?.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas?.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  // A piece too big for the view (a border always is) would be placed unseen, so
  // step back to the whole canvas once, as it arrives. Smaller pieces and later
  // zooming are left alone. The strip kept clear is the placing bar's.
  const placing = !!pendingText;
  useEffect(() => {
    const view = containerRef.current;
    if (!placing || !pendingText || !view) return;
    const bar = 80;
    const room = { width: view.clientWidth - 16, height: view.clientHeight - bar - 16 };
    if (pendingText.width * cellSize <= room.width && pendingText.height * cellSize <= room.height) return;
    setZoom(Math.min(zoom, room.width / (gridWidth * 20), room.height / (gridHeight * 20)));
    setPan(0, -bar / 2);
    // Only when a piece arrives, not as it is moved, resized or zoomed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPending]);

  // Scrollbar calculations
  const canvasPixelWidth = gridWidth * cellSize;
  const canvasPixelHeight = gridHeight * cellSize;
  const containerWidth = containerRef.current?.clientWidth || 1;
  const containerHeight = containerRef.current?.clientHeight || 1;

  // Total scrollable range: canvas can pan from showing right edge to left edge
  const totalScrollX = Math.max(canvasPixelWidth, containerWidth);
  const totalScrollY = Math.max(canvasPixelHeight, containerHeight);

  // Thumb sizes (proportional to visible area)
  const thumbWidthPct = Math.min(100, (containerWidth / totalScrollX) * 100);
  const thumbHeightPct = Math.min(100, (containerHeight / totalScrollY) * 100);

  // Pan range: how far pan can go in each direction from center
  const panRangeX = (canvasPixelWidth + containerWidth) / 2;
  const panRangeY = (canvasPixelHeight + containerHeight) / 2;

  // Thumb position (0 = scrolled fully left/up, 100-thumbSize = fully right/down)
  const scrollPctX = panRangeX > 0 ? ((panRangeX - panX) / (2 * panRangeX)) * 100 : 0;
  const scrollPctY = panRangeY > 0 ? ((panRangeY - panY) / (2 * panRangeY)) * 100 : 0;

  const thumbLeftPct = Math.max(0, Math.min(100 - thumbWidthPct, scrollPctX - thumbWidthPct / 2));
  const thumbTopPct = Math.max(0, Math.min(100 - thumbHeightPct, scrollPctY - thumbHeightPct / 2));

  const showHScrollbar = thumbWidthPct < 98;
  const showVScrollbar = thumbHeightPct < 98;

  const handleHScrollbarClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickPct = (e.clientX - rect.left) / rect.width;
    const newPanX = panRangeX - clickPct * 2 * panRangeX;
    setPan(newPanX, panY);
  }, [panRangeX, panY, setPan]);

  const handleVScrollbarClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickPct = (e.clientY - rect.top) / rect.height;
    const newPanY = panRangeY - clickPct * 2 * panRangeY;
    setPan(panX, newPanY);
  }, [panRangeY, panX, setPan]);

  return (
    <div
      ref={containerRef}
      className="flex-1 overflow-hidden bg-slate-100 dark:bg-slate-800 relative touch-none"
      style={{ overscrollBehavior: 'none' }}
    >
      {/* Canvas hint bar — always visible, shows current tool/color/size/zoom */}
      {!pendingText && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-slate-900/85 dark:bg-slate-800/90 backdrop-blur-sm rounded-full px-3 py-1.5 flex items-center gap-3 z-20 shadow-lg border border-slate-700">
          {/* Current color swatch (tappable on mobile to open color picker) */}
          <button
            onClick={onShowColors}
            className="-my-1.5 -ml-3 min-h-10 min-w-12 justify-center md:min-h-0 md:my-0 md:ml-0 flex items-center gap-1.5 hover:bg-slate-700/50 rounded-full px-1.5 py-0.5 transition-colors"
            title={currentColor ? `${currentColor.dmcNumber} ${currentColor.name} — tap to change` : "Pick a color"}
          >
            <div
              className="w-5 h-5 rounded-full border border-white/30 flex-shrink-0"
              style={{ backgroundColor: currentColor?.hex || "#666" }}
            />
            <span className="text-xs font-medium text-white hidden sm:inline">
              {currentColor?.dmcNumber || "—"}
            </span>
          </button>

          <div className="w-px h-4 bg-slate-600" />

          {/* Current tool */}
          <span className="text-xs font-medium text-slate-200 capitalize">
            {currentTool}
          </span>

          {/* Tool-specific size */}
          {currentTool === "brush" && (
            <span className="text-xs text-slate-400">size {brushSize}</span>
          )}
          {currentTool === "eraser" && (
            <span className="text-xs text-slate-400">size {eraserSize}</span>
          )}
          {mirror && (
            <span className="flex items-center gap-1 text-xs text-slate-200">
              <FlipHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Mirror</span>
            </span>
          )}

          <div className="w-px h-4 bg-slate-600" />

          {/* Zoom indicator */}
          <span className="text-xs text-slate-400 font-mono">
            {Math.round(zoom * 100)}%
          </span>

          {/* Selection contextual action */}
          {selection && (
            <>
              <div className="w-px h-4 bg-slate-600" />
              <button
                onClick={clearSelection}
                className="text-xs text-slate-200 hover:text-white underline underline-offset-2"
                title="Clear selection (Esc)"
              >
                Clear selection
              </button>
            </>
          )}
        </div>
      )}

      {/* Inner wrapper that handles pan/zoom transform */}
      <div
        className="w-full h-full flex items-center justify-center p-2 md:p-4"
        style={{ transform: `translate(${panX}px, ${panY}px)` }}
      >
        {/* The wrapper is the canvas's own size, for the cursor to sit in. */}
        <div className="relative shrink-0">
          <canvas
            ref={canvasRef}
            // An application, so a screen reader hands over the arrow keys.
            role="application"
            aria-label={`Design canvas, ${gridWidth} stitches wide and ${gridHeight} high`}
            aria-describedby="canvas-keys"
            tabIndex={0}
            data-skip-to
            onKeyDown={handleCanvasKeyDown}
            onKeyUp={handleCanvasKeyUp}
            onFocus={handleCanvasFocus}
            onBlur={handleCanvasBlur}
            onPointerDown={handleCanvasPointerDown}
            className={`block shadow-lg touch-none ${pendingText ? "cursor-cell" : currentTool === "pan" ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"}`}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseLeave}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchCancel}
          />
          {cursor && (
            <div
              aria-hidden="true"
              data-canvas-cursor
              className="pointer-events-none absolute z-10 border-2 border-white outline-2 outline-black"
              style={{ left: cursor.x * cellSize, top: cursor.y * cellSize, width: cellSize, height: cellSize, minWidth: 6, minHeight: 6 }}
            />
          )}
        </div>
      </div>
      <p id="canvas-keys" className="sr-only">
        Arrow keys move one square. Space or Enter uses the tool there. Shift with an arrow draws a line. For Rectangle and Select, press Space to start and again to finish.
      </p>
      <p role="status" className="sr-only">{cursorText}</p>
      {cursor && !pendingText && (
        <p aria-hidden="true" className="pointer-events-none absolute bottom-4 left-1/2 z-20 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-1.5 text-center text-xs text-white dark:bg-white dark:text-slate-900">
          <span className="font-mono">{`Row ${cursor.y + 1}, column ${cursor.x + 1}`}</span>
          {" · "}
          {rectangle || moveRef.current ? "Arrows, then Space to finish. Esc to cancel" : "Arrows move, Space uses the tool, Shift + arrow draws"}
        </p>
      )}

      {/* Text/Shape/Paste placement mode indicator */}
      {pendingText && (
        <>
          {/* Sticky bottom action bar - always visible while placing */}
          <div className="absolute bottom-0 left-0 right-0 bg-slate-900 dark:bg-slate-800 text-white border-t border-slate-700 z-30 px-3 py-3">
            <div className="flex items-center justify-between gap-3 max-w-5xl mx-auto flex-wrap">
              {/* Status text */}
              <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                <div>
                  <p className="text-sm font-semibold leading-tight">
                    {pendingText.isPaste ? "Pasting" : pendingText.isDesign ? "Placing design" : pendingText.isImage ? "Placing image" : pendingText.isShape ? "Placing shape" : "Placing text"}
                  </p>
                  <p className="text-xs text-slate-300 leading-tight">
                    {pendingText.stepsLeft && !pendingText.stepsLeft.larger && pendingText.placedPosition
                      ? pendingText.stepsLeft.smaller
                        ? "This is the largest size that fits. Pick another spot to move it, or press Done"
                        : "This is the only size that fits. Pick another spot to move it, or press Done"
                      : pendingText.isImage
                      ? "Drag to move, − / + to resize, then press Done"
                      : pendingText.placedPosition
                      ? "Pick another spot to move it, or press Done"
                      : "Pick a spot on the canvas"}
                  </p>
                </div>
              </div>

              {/* Resize buttons for shapes and text */}
              {isPlaceable(pendingText) && onResizePendingShape && (
                <div className="flex items-center gap-1 rounded-lg">
                  <button
                    onClick={() => onResizePendingShape(-0.25)}
                    disabled={pendingText.stepsLeft?.smaller === false}
                    className="w-10 h-10 md:w-8 md:h-8 flex items-center justify-center bg-slate-700 hover:bg-slate-600 disabled:opacity-40 disabled:hover:bg-slate-700 rounded text-lg font-bold"
                    title="Make smaller"
                  >
                    −
                  </button>
                  <span className="text-xs w-14 text-center font-mono">
                    {pendingText.width}×{pendingText.height}
                  </span>
                  <button
                    onClick={() => onResizePendingShape(0.25)}
                    disabled={pendingText.stepsLeft?.larger === false}
                    className="w-10 h-10 md:w-8 md:h-8 flex items-center justify-center bg-slate-700 hover:bg-slate-600 disabled:opacity-40 disabled:hover:bg-slate-700 rounded text-lg font-bold"
                    title="Make larger"
                  >
                    +
                  </button>
                </div>
              )}

              {/* Flip buttons for paste mode */}
              {pendingText.isPaste && (
                <div className="flex items-center gap-1 rounded-lg">
                  <button
                    onClick={onFlipPendingHorizontal}
                    className="w-10 h-10 md:w-8 md:h-8 flex items-center justify-center bg-slate-700 hover:bg-slate-600 rounded text-sm"
                    title="Flip Horizontal"
                  >
                    <FlipHorizontal2 className="w-4 h-4" aria-label="Flip horizontal" />
                  </button>
                  <button
                    onClick={onFlipPendingVertical}
                    className="w-10 h-10 md:w-8 md:h-8 flex items-center justify-center bg-slate-700 hover:bg-slate-600 rounded text-sm"
                    title="Flip Vertical"
                  >
                    <FlipVertical2 className="w-4 h-4" aria-label="Flip vertical" />
                  </button>
                  <span className="text-xs ml-1 font-mono">
                    {pendingText.width}×{pendingText.height}
                  </span>
                </div>
              )}

              {/* Action buttons */}
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  onClick={onCancelTextPlacement}
                  className="min-h-10 px-3 py-2 border border-slate-600 hover:bg-slate-700 rounded text-sm font-medium"
                  title="Cancel (Esc)"
                >
                  Cancel
                </button>
                {isPlaceable(pendingText) && pendingText.placedPosition && (
                  <button
                    onClick={onConfirmPlacement}
                    className="min-h-10 px-5 py-2 bg-rose-900 hover:bg-rose-800 rounded text-sm font-semibold"
                    title="Confirm (Enter)"
                  >
                    Done
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {!pendingText && overlay}

      {/* Horizontal scrollbar */}
      {showHScrollbar && (
        <div
          className="absolute bottom-0 left-0 right-3 h-3 bg-slate-200/60 dark:bg-slate-700/60 cursor-pointer z-20 hover:bg-slate-200/80 dark:hover:bg-slate-700/80 transition-colors"
          onClick={handleHScrollbarClick}
        >
          <div
            className="absolute top-0.5 h-2 bg-slate-400/70 dark:bg-slate-500/70 rounded-full hover:bg-slate-500 dark:hover:bg-slate-400 transition-colors min-w-[24px]"
            style={{ left: `${thumbLeftPct}%`, width: `${thumbWidthPct}%` }}
          />
        </div>
      )}

      {/* Vertical scrollbar */}
      {showVScrollbar && (
        <div
          className="absolute top-0 right-0 bottom-3 w-3 bg-slate-200/60 dark:bg-slate-700/60 cursor-pointer z-20 hover:bg-slate-200/80 dark:hover:bg-slate-700/80 transition-colors"
          onClick={handleVScrollbarClick}
        >
          <div
            className="absolute left-0.5 w-2 bg-slate-400/70 dark:bg-slate-500/70 rounded-full hover:bg-slate-500 dark:hover:bg-slate-400 transition-colors min-h-[24px]"
            style={{ top: `${thumbTopPct}%`, height: `${thumbHeightPct}%` }}
          />
        </div>
      )}

      {/* Corner */}
      {showHScrollbar && showVScrollbar && (
        <div className="absolute bottom-0 right-0 w-3 h-3 bg-slate-200/60 dark:bg-slate-700/60 z-20" />
      )}
    </div>
  );
}
