"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { X } from "lucide-react";
import { useEditorStore } from "@/lib/store";
import { getDmcColorByNumber, DMC_PEARL_COTTON, DmcColor, searchDmcColors } from "@/lib/dmc-pearl-cotton";
import {
  renderTextToPixels,
  addBorder,
  TEXT_FONTS,
  RenderedText,
  BorderOptions,
} from "@/lib/text-renderer";
import { Modal } from "@/components/Modal";

// Helper to get contrasting text color
function getContrastColor(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5 ? "#000000" : "#FFFFFF";
}

// Color picker component for text
export function TextColorPicker({
  title = "Select Text Color",
  currentColor,
  onSelect,
  onClose,
}: {
  title?: string;
  currentColor: DmcColor | null;
  onSelect: (color: DmcColor) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");

  const filteredColors = useMemo(() => {
    if (!search.trim()) {
      // Show common colors first when no search
      const common = ["310", "blanc", "ecru", "321", "815", "666", "817", "349", "498", "3801"];
      const commonColors = common
        .map(num => DMC_PEARL_COTTON.find(c => c.dmcNumber === num))
        .filter(Boolean) as DmcColor[];
      return [...commonColors, ...DMC_PEARL_COTTON.filter(c => !common.includes(c.dmcNumber))];
    }
    return searchDmcColors(search);
  }, [search]);

  return (
    <Modal onClose={onClose} className="fixed inset-0 bg-black/70 flex items-center justify-center z-[60] p-4">
      <div className="bg-white dark:bg-slate-800 rounded-xl w-full max-w-lg max-h-[85vh] overflow-hidden flex flex-col">
        <div className="p-4 border-b border-slate-200 dark:border-slate-700">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">{title}</h3>
            <button
              onClick={onClose}
              className="-m-2.5 flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-5 h-5" aria-label="Close" />
            </button>
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search by DMC number or color name" placeholder="Search by DMC number or color name..."
            className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-rose-800"
            autoFocus
          />
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
            {filteredColors.slice(0, 100).map((color: DmcColor) => (
              <button
                key={color.dmcNumber}
                onClick={() => onSelect(color)}
                className={`p-2 rounded-lg border-2 transition-all text-center ${
                  currentColor?.dmcNumber === color.dmcNumber
                    ? "border-slate-900 ring-1 ring-slate-900 dark:border-white dark:ring-white"
                    : "border-slate-200 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-400"
                }`}
              >
                <div
                  className="w-full aspect-square rounded-md mb-1 flex items-center justify-center text-xs font-bold"
                  style={{ backgroundColor: color.hex, color: getContrastColor(color.hex) }}
                >
                  {color.dmcNumber}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 truncate" title={color.name}>
                  {color.name.length > 10 ? color.name.slice(0, 10) + "..." : color.name}
                </p>
              </button>
            ))}
          </div>
          {filteredColors.length > 100 && (
            <p className="text-center text-sm text-slate-500 dark:text-slate-400 mt-3">
              Showing first 100 results. Search to narrow down.
            </p>
          )}
          {filteredColors.length === 0 && (
            <p className="text-center text-slate-500 dark:text-slate-400 py-8">No colors found</p>
          )}
        </div>
      </div>
    </Modal>
  );
}

interface AddTextDialogProps {
  onClose: () => void;
  onAddText: (
    pixels: (string | null)[][],
    width: number,
    height: number,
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
    },
    dmcNumber?: string
  ) => void;
  /** Goes under the heading: tabs for an app with more to add here, and what the other tabs hold. */
  tabs?: React.ReactNode;
  /** False while another tab is open. */
  showForm?: boolean;
}

export default function AddTextDialog({ onClose, onAddText, tabs, showForm = true }: AddTextDialogProps) {
  const { currentColor, setCurrentColor } = useEditorStore();
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  // Text settings
  const [text, setText] = useState("");
  const [selectedFont, setSelectedFont] = useState(TEXT_FONTS[0].id);
  const [heightInStitches, setHeightInStitches] = useState(12);
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [letterSpacing, setLetterSpacing] = useState(0);

  // Border settings
  const [borderEnabled, setBorderEnabled] = useState(false);
  const [borderWidth, setBorderWidth] = useState(1);
  const [borderPadding, setBorderPadding] = useState(2);

  // Color picker state
  const [showColorPicker, setShowColorPicker] = useState(false);

  // Rendered result
  const [rendered, setRendered] = useState<RenderedText | null>(null);

  const dmcNumber = currentColor?.dmcNumber || "310"; // Default to black
  const textColor = currentColor?.hex || "#000000";

  // Get font family from selected font
  const fontFamily = TEXT_FONTS.find((f) => f.id === selectedFont)?.family || TEXT_FONTS[0].family;

  // Render text when settings change
  useEffect(() => {
    if (!text.trim()) {
      setRendered(null);
      return;
    }

    const result = renderTextToPixels(
      {
        text,
        fontFamily,
        heightInStitches,
        bold,
        italic,
        letterSpacing,
      },
      dmcNumber
    );

    const borderOptions: BorderOptions = {
      enabled: borderEnabled,
      width: borderWidth,
      padding: borderPadding,
    };

    const withBorder = addBorder(result, borderOptions, dmcNumber);
    setRendered(withBorder);
  }, [text, fontFamily, heightInStitches, bold, italic, letterSpacing, borderEnabled, borderWidth, borderPadding, dmcNumber]);

  // Draw preview
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !rendered || rendered.width === 0) {
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#1c1c1c";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = "#a3a3a3";
          ctx.font = "14px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText("Type text above to preview", canvas.width / 2, canvas.height / 2);
        }
      }
      return;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Calculate cell size to fit in preview
    const maxWidth = canvas.width;
    const maxHeight = canvas.height;
    const cellSize = Math.min(
      Math.floor(maxWidth / rendered.width),
      Math.floor(maxHeight / rendered.height),
      8 // Max cell size
    );

    // Calculate offset to center
    const totalWidth = rendered.width * cellSize;
    const totalHeight = rendered.height * cellSize;
    const offsetX = Math.floor((maxWidth - totalWidth) / 2);
    const offsetY = Math.floor((maxHeight - totalHeight) / 2);

    // Clear canvas
    ctx.fillStyle = "#1c1c1c";
    ctx.fillRect(0, 0, maxWidth, maxHeight);

    // Draw grid background
    ctx.fillStyle = "#333333";
    ctx.fillRect(offsetX, offsetY, totalWidth, totalHeight);

    // Draw pixels
    for (let y = 0; y < rendered.height; y++) {
      for (let x = 0; x < rendered.width; x++) {
        const dmcNum = rendered.pixels[y]?.[x];
        if (dmcNum) {
          // Look up hex color from DMC number
          const dmcColor = getDmcColorByNumber(dmcNum);
          ctx.fillStyle = dmcColor?.hex || textColor;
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
    for (let x = 0; x <= rendered.width; x++) {
      ctx.beginPath();
      ctx.moveTo(offsetX + x * cellSize, offsetY);
      ctx.lineTo(offsetX + x * cellSize, offsetY + totalHeight);
      ctx.stroke();
    }
    for (let y = 0; y <= rendered.height; y++) {
      ctx.beginPath();
      ctx.moveTo(offsetX, offsetY + y * cellSize);
      ctx.lineTo(offsetX + totalWidth, offsetY + y * cellSize);
      ctx.stroke();
    }
  }, [rendered, showForm]);

  const handleAdd = useCallback(() => {
    if (rendered && rendered.width > 0) {
      // Pass text options for resize capability during placement
      onAddText(
        rendered.pixels,
        rendered.width,
        rendered.height,
        {
          text,
          fontFamily,
          heightInStitches,
          bold,
          italic,
          letterSpacing,
          borderEnabled,
          borderWidth,
          borderPadding,
        },
        dmcNumber
      );
    }
  }, [rendered, onAddText, text, fontFamily, heightInStitches, bold, italic, letterSpacing, borderEnabled, borderWidth, borderPadding, dmcNumber]);

  return (
    <Modal onClose={onClose}>
      <div className="bg-white dark:bg-slate-800 rounded-xl p-6 w-full max-w-lg shadow-xl max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Add Text</h2>
          <button
            onClick={onClose}
            className="-m-2.5 flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-5 h-5" aria-label="Close" />
          </button>
        </div>

        {tabs}
        {showForm && (<>
        {/* Text input */}
        <div className="mb-4">
          <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Text</label>
          <input aria-label="Text"
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Enter your text..."
            className="w-full px-4 py-3 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white text-lg focus:outline-none focus:ring-2 focus:ring-rose-800"
            autoFocus
          />
        </div>

        {/* Font and style */}
        <div className="grid grid-cols-2 gap-4 mb-4">
          <div>
            <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Font</label>
            <select aria-label="Font"
              value={selectedFont}
              onChange={(e) => setSelectedFont(e.target.value)}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-800"
            >
              {TEXT_FONTS.map((font) => (
                <option key={font.id} value={font.id}>
                  {font.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Height (stitches)</label>
            <input aria-label="Height (stitches)"
              type="number"
              min="6"
              max="100"
              value={heightInStitches}
              onChange={(e) => setHeightInStitches(Number(e.target.value))}
              className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-800"
            />
          </div>
        </div>

        {/* Bold/Italic toggles and color */}
        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setBold(!bold)}
            className={`px-4 py-2 rounded-lg font-bold transition-colors ${
              bold
                ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600"
            }`}
          >
            B
          </button>
          <button
            onClick={() => setItalic(!italic)}
            className={`px-4 py-2 rounded-lg italic transition-colors ${
              italic
                ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600"
            }`}
          >
            I
          </button>
          <div className="flex-1" />
          <div className="flex items-center gap-2">
            <span className="text-sm text-slate-500 dark:text-slate-400">Color:</span>
            <button
              onClick={() => setShowColorPicker(true)}
              className="w-8 h-8 rounded border-2 border-slate-500 hover:border-slate-900 dark:hover:border-white transition-colors cursor-pointer"
              style={{ backgroundColor: textColor }}
              title={currentColor ? `DMC ${currentColor.dmcNumber} - Click to change` : "Click to select color"}
            />
            {currentColor && (
              <span className="text-xs text-slate-500 dark:text-slate-400">{currentColor.dmcNumber}</span>
            )}
          </div>
        </div>

        {/* Letter spacing */}
        <div className="mb-4 p-3 bg-slate-100 dark:bg-slate-700/50 rounded-lg">
          <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Letter Spacing</label>
          <div className="flex items-center gap-3">
            <input aria-label="Letter spacing"
              type="range"
              min="-5"
              max="20"
              value={letterSpacing}
              onChange={(e) => setLetterSpacing(Number(e.target.value))}
              className="flex-1"
            />
            <span className="text-sm text-slate-600 dark:text-slate-300 w-12 text-right">
              {letterSpacing > 0 ? `+${letterSpacing}` : letterSpacing}
            </span>
          </div>
          <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span>Tight</span>
            <span>Normal</span>
            <span>Wide</span>
          </div>
        </div>

        {/* Border options */}
        <div className="mb-4 p-3 bg-slate-100 dark:bg-slate-700/50 rounded-lg">
          <label className="flex items-center gap-2 cursor-pointer mb-3">
            <input
              type="checkbox"
              checked={borderEnabled}
              onChange={(e) => setBorderEnabled(e.target.checked)}
              className="w-4 h-4 text-rose-900 bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 rounded focus:ring-rose-800"
            />
            <span className="text-slate-600 dark:text-slate-300">Add border</span>
          </label>

          {borderEnabled && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Border width</label>
                <input aria-label="Border width"
                  type="number"
                  min="1"
                  max="5"
                  value={borderWidth}
                  onChange={(e) => setBorderWidth(Number(e.target.value))}
                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Padding</label>
                <input aria-label="Padding"
                  type="number"
                  min="0"
                  max="10"
                  value={borderPadding}
                  onChange={(e) => setBorderPadding(Number(e.target.value))}
                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
                />
              </div>
            </div>
          )}
        </div>

        {/* Preview */}
        <div className="mb-4">
          <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Preview</label>
          <canvas
            ref={previewCanvasRef}
            width={400}
            height={150}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-600"
          />
          {rendered && rendered.width > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 text-center">
              Size: {rendered.width} × {rendered.height} stitches
            </p>
          )}
        </div>

        {/* Tip */}
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
          Tip: Select a DMC color first. After adding, click on the canvas to place the text.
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
            disabled={!rendered || rendered.width === 0}
            className="flex-1 py-2.5 px-4 bg-rose-900 text-white rounded-lg hover:bg-rose-950 disabled:opacity-50 disabled:cursor-not-allowed font-medium"
          >
            Add to Canvas
          </button>
        </div>
        </>)}
      </div>

      {/* Color picker modal */}
      {showColorPicker && (
        <TextColorPicker
          currentColor={currentColor}
          onSelect={(color) => {
            setCurrentColor(color);
            setShowColorPicker(false);
          }}
          onClose={() => setShowColorPicker(false)}
        />
      )}
    </Modal>
  );
}
