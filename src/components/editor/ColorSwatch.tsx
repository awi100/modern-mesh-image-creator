"use client";

import React, { memo } from "react";
import { DmcColor } from "@/lib/dmc-pearl-cotton";

function getContrastTextColor(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5 ? "#000000" : "#FFFFFF";
}

interface ColorSwatchProps {
  color: DmcColor;
  isCurrentColor: boolean;
  isReplaceFrom: boolean;
  isReplaceTo: boolean;
  isRemoveTarget: boolean;
  isSelecting: boolean;
  selectingRemove: boolean;
  selectingFor: 'from' | 'to' | null;
  isInStock: boolean;
  hasInventoryData: boolean;
  /**
   * DMC does not sell this colour in the thread this design needs buying.
   *
   * Passed in rather than derived here, because it depends on the DESIGN as
   * well as the colour: a sourced 13ct intro kit arrives with its thread
   * already packed, so what DMC does or does not spin is not our problem on
   * that design and the mark would be noise.
   */
  unbuyable: boolean;
  /** Needs an explicit confirmation before it can be used. See dmc-restricted.ts. */
  restricted: boolean;
  onClick: () => void;
}

function ColorSwatchComponent({
  color,
  isCurrentColor,
  isReplaceFrom,
  isReplaceTo,
  isRemoveTarget,
  isSelecting,
  selectingRemove,
  selectingFor,
  isInStock,
  hasInventoryData,
  unbuyable,
  restricted,
  onClick,
}: ColorSwatchProps) {
  // "Not in stock" means we ran out; `unbuyable` means DMC never made it in
  // the thread we buy, so no amount of ordering will fix it. Different
  // problem, different mark — the stock dot would read as temporary.
  return (
    <button
      onClick={onClick}
      className={`aspect-square rounded-md border-2 transition-all flex items-center justify-center relative ${
        isRemoveTarget
          ? "border-red-500 scale-110 z-10 ring-2 ring-red-500/50"
          : isReplaceFrom
          ? "border-orange-500 scale-110 z-10 ring-2 ring-orange-500/50"
          : isReplaceTo
          ? "border-green-500 scale-110 z-10 ring-2 ring-green-500/50"
          : isCurrentColor && !isSelecting
          ? "border-white scale-110 z-10"
          : selectingRemove
          ? "border-transparent hover:border-red-400 hover:scale-105"
          : selectingFor
          ? "border-transparent hover:border-orange-400 hover:scale-105"
          : "border-transparent hover:border-white/50"
      }${!isInStock && hasInventoryData ? " opacity-40" : ""}`}
      style={{ backgroundColor: color.hex }}
      title={`DMC ${color.dmcNumber} - ${color.name}${
        unbuyable
          ? " — NOT sold as Pearl Cotton Size 5 (stranded cotton only), so a kit cannot be packed with it"
          : restricted
          ? " — asks for confirmation before use: slow to restock"
          : isInStock
          ? " (In Stock)"
          : hasInventoryData
          ? " (Not In Stock)"
          : ""
      }`}
    >
      <span
        className="text-[8px] font-bold leading-none select-none"
        style={{ color: getContrastTextColor(color.hex) }}
      >
        {color.dmcNumber}
      </span>
      {isInStock && !unbuyable && (
        <span className="absolute top-0 right-0 w-2 h-2 bg-green-400 rounded-full border border-green-600" />
      )}
      {restricted && !unbuyable && (
        // Bottom-left, so it cannot be mistaken for the top-right stock dot.
        <span className="absolute bottom-0 left-0 px-[2px] text-[7px] font-bold leading-none rounded-tr bg-sky-500 text-white select-none">
          ?
        </span>
      )}
      {unbuyable && (
        // A line straight through the swatch: visible at this size without
        // stealing the square from the colour it is there to show.
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          viewBox="0 0 10 10"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line x1="0" y1="10" x2="10" y2="0" stroke="#dc2626" strokeWidth="1.2" />
          <line x1="0" y1="10" x2="10" y2="0" stroke="#fff" strokeWidth="0.4" />
        </svg>
      )}
    </button>
  );
}

// Memoize to prevent unnecessary re-renders when other colors change
export const ColorSwatch = memo(ColorSwatchComponent, (prevProps, nextProps) => {
  return (
    prevProps.color.dmcNumber === nextProps.color.dmcNumber &&
    prevProps.isCurrentColor === nextProps.isCurrentColor &&
    prevProps.isReplaceFrom === nextProps.isReplaceFrom &&
    prevProps.isReplaceTo === nextProps.isReplaceTo &&
    prevProps.isRemoveTarget === nextProps.isRemoveTarget &&
    prevProps.isSelecting === nextProps.isSelecting &&
    prevProps.selectingRemove === nextProps.selectingRemove &&
    prevProps.selectingFor === nextProps.selectingFor &&
    prevProps.isInStock === nextProps.isInStock &&
    prevProps.hasInventoryData === nextProps.hasInventoryData &&
    prevProps.unbuyable === nextProps.unbuyable &&
    prevProps.restricted === nextProps.restricted
  );
});
