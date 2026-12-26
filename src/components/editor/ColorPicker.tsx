"use client";

import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useEditorStore } from "@/lib/store";
import { DMC_PEARL_COTTON, DmcColor, searchDmcColors, findSimilarInStockColor, getSimilarityDescription } from "@/lib/dmc-pearl-cotton";
import { ColorSwatch } from "./ColorSwatch";
import { unbuyableAmong, isUnbuyableInPearl5 } from "@/lib/dmc-availability";
import { needsThreadInventory } from "@/lib/sourcing";
import { isRestricted, restrictionReason, restrictedAmong } from "@/lib/dmc-restricted";
import { threadSizeForMesh, type MeshCount } from "@/lib/yarn-calculator";

/** Which slot a swatch click fills. */
type ClickTarget = 'from' | 'to' | 'remove' | 'current';

export default function ColorPicker() {
  const { currentColor, setCurrentColor, getUsedColors, replaceAllColor, meshCount } = useEditorStore();
  // Every live thread row is Size 5; Size 3 is retired (see CLAUDE.md). Asking
  // for size=3 returned an empty list, so on a 13ct design every stock signal
  // in this panel silently disappeared rather than reading wrong.
  const threadSize = threadSizeForMesh(meshCount as MeshCount);
  const [searchQuery, setSearchQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [showReplacePanel, setShowReplacePanel] = useState(false);
  const [replaceFrom, setReplaceFrom] = useState<DmcColor | null>(null);
  const [replaceTo, setReplaceTo] = useState<DmcColor | null>(null);
  const [selectingFor, setSelectingFor] = useState<'from' | 'to' | null>(null);

  // Remove color mode
  const [showRemovePanel, setShowRemovePanel] = useState(false);
  const [removeColor, setRemoveColor] = useState<DmcColor | null>(null);
  const [selectingRemove, setSelectingRemove] = useState(false);

  // A colour that needs saying yes to before it can be used, and the ones
  // already said yes to.
  //
  // Confirmed colours are remembered for the session rather than asked about
  // every time: the point is that nobody reaches for one by accident, not to
  // nag someone who has decided. It resets when the editor remounts, which is
  // the right granularity — a new sitting is a new decision.
  // The pending colour carries the slot it was clicked FOR. Re-running the
  // click on confirm would read whichever slot is selected by then, so
  // opening "To", clicking 03, then switching to "From" and pressing "Yes"
  // would set it as the colour being replaced AWAY — the opposite of what the
  // button says, and it would bank the confirmation for a question never
  // actually answered.
  const [pendingRestricted, setPendingRestricted] = useState<
    { color: DmcColor; target: ClickTarget } | null
  >(null);
  // A ref, not state: nothing renders from it, and the swatches are memoized,
  // so a swatch whose props have not changed keeps the click handler it was
  // given. Closed over state, that handler would still hold the Set from
  // before the confirmation and ask a second time.
  const confirmedRestricted = useRef<Set<string>>(new Set());

  // Color recommendation for out-of-stock colors
  const [recommendation, setRecommendation] = useState<{
    selected: DmcColor;
    suggested: DmcColor;
    deltaE: number;
    // Which problem the panel is reporting. The two look alike and are not:
    // out of stock is a reorder, unbuyable is permanent. The panel was
    // written for the first and hardcoded its words, so without this the
    // headings go on saying "Out of Stock" over a colour nobody can order.
    reason: "stock" | "unbuyable";
  } | null>(null);

  // Inventory: fetch stock for THIS design's thread size
  // 13ct designs use Size 3, all other meshes use Size 5
  const [inStockSet, setInStockSet] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetch(`/api/inventory?size=${threadSize}`)
      .then((res) => (res.ok ? res.json() : []))
      .then((items: { dmcNumber: string; skeins: number }[]) => {
        setInStockSet(new Set(items.filter((i) => i.skeins > 0).map((i) => i.dmcNumber)));
      })
      .catch(() => {});
  }, [threadSize]);

  const usedColors = getUsedColors();

  // Colours already in the design that cannot be bought as Pearl Cotton Size
  // 5. Worth saying loudly and permanently rather than only at the moment of
  // picking: a design can reach this screen already carrying one, drawn
  // before anybody knew, and the cost lands much later — at the printer, on a
  // canvas that can then never be kitted.
  //
  // Only for designs we buy thread for. A sourced 13ct intro kit arrives from
  // the supplier with its thread already packed, so whether DMC spins a
  // colour as Pearl Cotton Size 5 says nothing about whether that kit can be
  // made — and DMC 19 is in the catalogue for exactly those designs, so
  // without this gate the live Lightning Intro Kit would warn about a colour
  // nobody here will ever buy.
  const buysThread = needsThreadInventory(meshCount);
  const unbuyableUsed = useMemo(
    () => (buysThread ? unbuyableAmong(usedColors.map((c) => c.dmcNumber)) : []),
    [usedColors, buysThread]
  );
  const isUnbuyable = useCallback(
    (dmcNumber: string) => buysThread && isUnbuyableInPearl5(dmcNumber),
    [buysThread]
  );

  // Same gate as the unbuyable warnings, for the same reason: on a sourced
  // 13ct intro kit the supplier packs the thread, so how hard it is for US to
  // restock a colour is not a fact about that design.
  const isGated = useCallback(
    (dmcNumber: string) => buysThread && isRestricted(dmcNumber),
    [buysThread]
  );
  const restrictedUsed = useMemo(
    () => (buysThread ? restrictedAmong(usedColors.map((c) => c.dmcNumber)) : []),
    [usedColors, buysThread]
  );

  const filteredColors = useMemo(() => {
    if (searchQuery) {
      return searchDmcColors(searchQuery);
    }
    return showAll ? DMC_PEARL_COTTON : usedColors;
  }, [searchQuery, showAll, usedColors]);

  // What a click on a swatch is FOR. Named so the confirmation panel can
  // hold on to it rather than re-deriving it later from state that moved.
  const applyToTarget = useCallback(
    (color: DmcColor, target: ClickTarget) => {
      if (target === 'from') {
        setReplaceFrom(color);
        setSelectingFor(null);
        return;
      }
      if (target === 'to') {
        setReplaceTo(color);
        setSelectingFor(null);
        return;
      }
      if (target === 'remove') {
        setRemoveColor(color);
        setSelectingRemove(false);
        return;
      }

      // Not sold in the thread we buy, so no reordering fixes it. Offer the
      // nearest colour that IS buyable, using the same recommendation panel
      // as the out-of-stock case.
      if (isUnbuyable(color.dmcNumber)) {
        const buyable = DMC_PEARL_COTTON.filter((c) => !isUnbuyableInPearl5(c.dmcNumber)).map(
          (c) => c.dmcNumber
        );
        // Buyable AND on the shelf for preference — suggesting a colour that
        // solves the permanent problem but still has to be ordered is a worse
        // answer when a stocked one is just as close. Falls back to buyable
        // alone, which is the part that actually matters.
        const onShelf = buyable.filter((n) => inStockSet.has(n));
        const similar =
          (onShelf.length > 0 ? findSimilarInStockColor(color, new Set(onShelf)) : null) ??
          findSimilarInStockColor(color, new Set(buyable));
        if (similar) {
          setRecommendation({
            selected: color,
            suggested: similar.color,
            deltaE: similar.deltaE,
            reason: "unbuyable",
          });
          return;
        }
      }

      // Check if color is out of stock and we have inventory data
      const isOutOfStock = inStockSet.size > 0 && !inStockSet.has(color.dmcNumber);

      if (isOutOfStock) {
        // Try to find a similar in-stock color
        const similar = findSimilarInStockColor(color, inStockSet);
        if (similar) {
          setRecommendation({
            selected: color,
            suggested: similar.color,
            deltaE: similar.deltaE,
            reason: "stock",
          });
          return; // Don't select yet, show recommendation modal
        }
      }

      setCurrentColor(color);
    },
    [inStockSet, setCurrentColor, isUnbuyable]
  );

  const handleColorClick = useCallback(
    (color: DmcColor) => {
      const target: ClickTarget = selectingFor ?? (selectingRemove ? 'remove' : 'current');

      // Ask before this colour can go ONTO a design, which is both picking it
      // as the current colour and naming it as the target of a replace-all.
      // Not when it is the colour being replaced away or removed: those take
      // it off the design, which needs no permission.
      const needsConfirming =
        (target === 'to' || target === 'current') &&
        isGated(color.dmcNumber) &&
        !confirmedRestricted.current.has(color.dmcNumber);
      if (needsConfirming) {
        setPendingRestricted({ color, target });
        return;
      }
      // Any other swatch click answers the open question by walking away from
      // it; leaving the panel up would attach it to a colour nobody is
      // choosing.
      setPendingRestricted(null);
      applyToTarget(color, target);
    },
    [selectingFor, selectingRemove, isGated, applyToTarget]
  );

  const handleReplace = () => {
    if (replaceFrom && replaceTo) {
      replaceAllColor(replaceFrom.dmcNumber, replaceTo.dmcNumber);
      setReplaceFrom(null);
      setReplaceTo(null);
      setShowReplacePanel(false);
    }
  };

  const handleCloseReplace = () => {
    setShowReplacePanel(false);
    setReplaceFrom(null);
    setReplaceTo(null);
    setSelectingFor(null);
  };

  const handleRemove = () => {
    if (removeColor) {
      replaceAllColor(removeColor.dmcNumber, null);
      setRemoveColor(null);
      setShowRemovePanel(false);
    }
  };

  const handleCloseRemove = () => {
    setShowRemovePanel(false);
    setRemoveColor(null);
    setSelectingRemove(false);
  };

  // Confirming records the decision and then re-runs the original click, so
  // the colour still goes through every check below the gate — the
  // out-of-stock suggestion in particular. Approving a restricted colour must
  // not quietly approve everything else about it.
  const handleConfirmRestricted = () => {
    if (!pendingRestricted) return;
    const { color, target } = pendingRestricted;
    confirmedRestricted.current = new Set(confirmedRestricted.current).add(color.dmcNumber);
    setPendingRestricted(null);
    applyToTarget(color, target);
  };

  const handleUseRecommended = () => {
    if (recommendation) {
      setCurrentColor(recommendation.suggested);
      setRecommendation(null);
    }
  };

  const handleUseOriginal = () => {
    if (recommendation) {
      setCurrentColor(recommendation.selected);
      setRecommendation(null);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-800 md:border-l border-slate-200 dark:border-slate-700 w-full md:w-64 flex flex-col h-full">
      {/* Current color */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-700">
        <h2 className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-2">Current Color</h2>
        {currentColor ? (
          <div className="flex items-center gap-3">
            <div
              className="w-12 h-12 rounded-lg border-2 border-slate-300 dark:border-white/20"
              style={{ backgroundColor: currentColor.hex }}
            />
            <div>
              <p className="text-slate-900 dark:text-white font-medium">DMC {currentColor.dmcNumber}</p>
              <p className="text-slate-500 dark:text-slate-400 text-sm">{currentColor.name}</p>
            </div>
          </div>
        ) : (
          <p className="text-slate-500 dark:text-slate-400">No color selected</p>
        )}
      </div>

      {unbuyableUsed.length > 0 && (
        <div className="px-4 py-3 border-b border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40">
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
            {unbuyableUsed.length === 1 ? "1 color cannot be kitted" : `${unbuyableUsed.length} colors cannot be kitted`}
          </p>
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
            DMC {unbuyableUsed.join(", ")} {unbuyableUsed.length === 1 ? "is" : "are"} stranded cotton
            only — not made as Pearl Cotton Size 5. Replace {unbuyableUsed.length === 1 ? "it" : "them"} before
            this design is printed.
          </p>
        </div>
      )}

      {restrictedUsed.length > 0 && (
        <div className="px-4 py-3 border-b border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40">
          <p className="text-xs font-semibold text-sky-800 dark:text-sky-300">
            {restrictedUsed.length === 1
              ? "1 color is slow to restock"
              : `${restrictedUsed.length} colors are slow to restock`}
          </p>
          <p className="text-xs text-sky-700 dark:text-sky-400 mt-1">
            DMC {restrictedUsed.join(", ")} {restrictedUsed.length === 1 ? "is" : "are"} sold as
            Pearl Cotton Size 5 only through DMC&apos;s own new-colors bundle. Fine to keep —
            just check the skeins are here before this design is printed.
          </p>
        </div>
      )}

      {/* Search */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-700">
        <input
          type="text"
          aria-label="Search colors" placeholder="Search colors..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
        />
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 dark:border-slate-700">
        <button
          onClick={() => setShowAll(false)}
          aria-pressed={!showAll}
          className={`flex-1 py-2 text-sm ${
            !showAll ? "bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white" : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          Used ({usedColors.length})
        </button>
        <button
          onClick={() => setShowAll(true)}
          aria-pressed={showAll}
          className={`flex-1 py-2 text-sm ${
            showAll ? "bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white" : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          All Colors
        </button>
      </div>

      {/* Replace color toggle */}
      <div className="p-2 border-b border-slate-200 dark:border-slate-700">
        <button
          onClick={() => setShowReplacePanel(!showReplacePanel)}
          aria-expanded={showReplacePanel}
          className={`w-full py-2 px-3 rounded-lg text-sm flex items-center justify-center gap-2 ${
            showReplacePanel
              ? "bg-white text-slate-900"
              : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600"
          }`}
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
          </svg>
          Replace Color
        </button>
      </div>

      {/* Replace color panel */}
      {showReplacePanel && (
        <div className="p-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-750 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Replace Color</span>
            <button
              onClick={handleCloseReplace}
              className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white p-1"
            aria-label="Close"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* From color slot */}
            <button
              onClick={() => setSelectingFor('from')}
              aria-pressed={selectingFor === 'from'}
              className={`flex-1 p-2 rounded-lg border-2 transition-all ${
                selectingFor === 'from'
                  ? 'border-white bg-slate-700'
                  : 'border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
              }`}
            >
              <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">From</div>
              {replaceFrom ? (
                <div className="flex items-center gap-2">
                  <div
                    className="w-8 h-8 rounded border border-white/20"
                    style={{ backgroundColor: replaceFrom.hex }}
                  />
                  <span className="text-slate-900 dark:text-white text-xs truncate">{replaceFrom.dmcNumber}</span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded border-2 border-dashed border-slate-500 flex items-center justify-center">
                    <span className="text-slate-500 dark:text-slate-400 text-lg">+</span>
                  </div>
                  <span className="text-slate-500 dark:text-slate-400 text-xs">Select</span>
                </div>
              )}
            </button>

            {/* Arrow */}
            <div className="text-slate-500 dark:text-slate-400">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
            </div>

            {/* To color slot */}
            <button
              onClick={() => setSelectingFor('to')}
              aria-pressed={selectingFor === 'to'}
              className={`flex-1 p-2 rounded-lg border-2 transition-all ${
                selectingFor === 'to'
                  ? 'border-white bg-slate-700'
                  : 'border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
              }`}
            >
              <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">To</div>
              {replaceTo ? (
                <div className="flex items-center gap-2">
                  <div
                    className="w-8 h-8 rounded border border-white/20"
                    style={{ backgroundColor: replaceTo.hex }}
                  />
                  <span className="text-slate-900 dark:text-white text-xs truncate">{replaceTo.dmcNumber}</span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded border-2 border-dashed border-slate-500 flex items-center justify-center">
                    <span className="text-slate-500 dark:text-slate-400 text-lg">+</span>
                  </div>
                  <span className="text-slate-500 dark:text-slate-400 text-xs">Select</span>
                </div>
              )}
            </button>
          </div>

          {/* Selection hint */}
          {selectingFor && (
            <p className="text-xs text-slate-300 text-center">
              Click a color below to select the &quot;{selectingFor}&quot; color
            </p>
          )}

          {/* Replace button */}
          <button
            onClick={handleReplace}
            disabled={!replaceFrom || !replaceTo}
            className="w-full py-2 px-3 rounded-lg text-sm bg-rose-900 text-white hover:bg-rose-950 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Replace All
          </button>
        </div>
      )}

      {/* Remove color toggle */}
      <div className="p-2 border-b border-slate-200 dark:border-slate-700">
        <button
          onClick={() => {
            setShowRemovePanel(!showRemovePanel);
            if (showReplacePanel) handleCloseReplace();
          }}
          className={`w-full py-2 px-3 rounded-lg text-sm flex items-center justify-center gap-2 ${
            showRemovePanel
              ? "bg-red-600 text-white"
              : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600"
          }`}
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
          Remove Color
        </button>
      </div>

      {/* Remove color panel */}
      {showRemovePanel && (
        <div className="p-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-750 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Remove Color</span>
            <button
              onClick={handleCloseRemove}
              className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white p-1"
            aria-label="Close"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <p className="text-xs text-slate-400">
            Select a color to remove all its stitches (make them empty).
            Great for removing backgrounds from imported images.
          </p>

          {/* Color to remove slot */}
          <button
            onClick={() => setSelectingRemove(true)}
            className={`w-full p-2 rounded-lg border-2 transition-all ${
              selectingRemove
                ? 'border-red-500 bg-slate-700'
                : 'border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
            }`}
          >
            <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">Color to remove</div>
            {removeColor ? (
              <div className="flex items-center gap-2">
                <div
                  className="w-8 h-8 rounded border border-white/20"
                  style={{ backgroundColor: removeColor.hex }}
                />
                <span className="text-white text-sm">DMC {removeColor.dmcNumber} - {removeColor.name}</span>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded border-2 border-dashed border-slate-500 flex items-center justify-center">
                  <span className="text-slate-500 dark:text-slate-400 text-lg">+</span>
                </div>
                <span className="text-slate-500 dark:text-slate-400 text-sm">Click to select a color</span>
              </div>
            )}
          </button>

          {/* Selection hint */}
          {selectingRemove && (
            <p className="text-xs text-red-400 text-center">
              Click a color below to select it for removal
            </p>
          )}

          {/* Remove button */}
          <button
            onClick={handleRemove}
            disabled={!removeColor}
            className="w-full py-2 px-3 rounded-lg text-sm bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Remove All Instances
          </button>
        </div>
      )}

      {/* Confirmation for a gated colour. Deliberately ahead of the
          recommendation panel: this is the question about whether to use the
          colour at all, and the stock question only matters after a yes. */}
      {pendingRestricted && (
        <div className="p-3 border-b border-slate-700 bg-sky-900/30 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-sky-300 uppercase tracking-wider font-medium">
              Confirm color
            </span>
            <button
              onClick={() => setPendingRestricted(null)}
              className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white p-1"
              aria-label="Cancel"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div className="flex items-center gap-3">
            <div
              className="w-12 h-12 rounded-lg border-2 border-sky-400/50 flex-shrink-0"
              style={{ backgroundColor: pendingRestricted.color.hex }}
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">DMC {pendingRestricted.color.dmcNumber}</p>
              <p className="text-xs text-slate-400 truncate">{pendingRestricted.color.name}</p>
            </div>
          </div>

          <p className="text-xs text-slate-300">{restrictionReason(pendingRestricted.color.dmcNumber)}</p>
          <p className="text-xs text-slate-400">
            {inStockSet.has(pendingRestricted.color.dmcNumber)
              ? "We hold some now, but it is slow to replace."
              : inStockSet.size > 0
              ? "We hold none of it right now."
              : "Check stock before committing a design to it."}{" "}
            Use it only if this is the color you actually want.
          </p>

          <div className="flex gap-2">
            <button
              onClick={handleConfirmRestricted}
              className="flex-1 py-2 px-3 rounded-lg text-sm bg-sky-600 text-white hover:bg-sky-500 font-medium"
            >
              Yes, use {pendingRestricted.color.dmcNumber}
            </button>
            <button
              onClick={() => setPendingRestricted(null)}
              className="flex-1 py-2 px-3 rounded-lg text-sm bg-slate-600 text-white hover:bg-slate-500"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Color recommendation modal */}
      {recommendation && (
        <div className="p-3 border-b border-slate-700 bg-amber-900/30 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-amber-400 uppercase tracking-wider font-medium">
              {recommendation.reason === "unbuyable" ? "Cannot Be Kitted" : "Out of Stock"}
            </span>
            <button
              onClick={() => setRecommendation(null)}
              className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white p-1"
            aria-label="Close"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <p className="text-xs text-slate-300">
            <span className="font-medium text-white">DMC {recommendation.selected.dmcNumber}</span>{" "}
            {recommendation.reason === "unbuyable"
              ? "is not made as Pearl Cotton Size 5 — it is stranded cotton only, so a kit cannot be packed with it."
              : "is not in stock."}{" "}
            We found a similar color:
          </p>

          {/* Color comparison */}
          <div className="flex items-center gap-3">
            {/* Selected (out of stock) */}
            <div className="flex-1 text-center">
              <div
                className="w-12 h-12 rounded-lg border-2 border-red-500/50 mx-auto opacity-60"
                style={{ backgroundColor: recommendation.selected.hex }}
              />
              <p className="text-xs text-slate-400 mt-1">DMC {recommendation.selected.dmcNumber}</p>
              <p className="text-[10px] text-red-400">
                {recommendation.reason === "unbuyable" ? "Not sold in size 5" : "Out of stock"}
              </p>
            </div>

            {/* Arrow */}
            <svg className="w-5 h-5 text-slate-500 dark:text-slate-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
            </svg>

            {/* Suggested. For the unbuyable case the suggestion is chosen for
                being BUYABLE, which does not make it stocked — inventory
                covers about 77 of 480 colours — so the caption is read off
                the shelf rather than asserted. */}
            <div className="flex-1 text-center">
              <div
                className={`w-12 h-12 rounded-lg border-2 mx-auto ${
                  inStockSet.has(recommendation.suggested.dmcNumber)
                    ? "border-green-500/50"
                    : "border-slate-500/50"
                }`}
                style={{ backgroundColor: recommendation.suggested.hex }}
              />
              <p className="text-xs text-white mt-1">DMC {recommendation.suggested.dmcNumber}</p>
              {inStockSet.has(recommendation.suggested.dmcNumber) ? (
                <p className="text-[10px] text-green-400">In stock</p>
              ) : inStockSet.size > 0 ? (
                <p className="text-[10px] text-slate-400">Can be ordered</p>
              ) : null}
            </div>
          </div>

          {/* Similarity indicator */}
          <div className="text-center">
            <span className="text-xs px-2 py-1 rounded bg-slate-700 text-slate-300">
              {getSimilarityDescription(recommendation.deltaE)}
            </span>
          </div>

          {recommendation.reason === "unbuyable" && (
            // On the panel, not in a title: a tooltip is invisible on the
            // touch devices this editor is used on.
            <p className="text-[10px] text-amber-400 text-center">
              Out of stock is temporary; this is not. Using it anyway leaves a color the kit cannot
              be packed with.
            </p>
          )}

          {/* Action buttons */}
          <div className="flex gap-2">
            <button
              onClick={handleUseRecommended}
              className="flex-1 py-2 px-3 rounded-lg text-sm bg-green-600 text-white hover:bg-green-700 font-medium"
            >
              Use {recommendation.suggested.dmcNumber}
            </button>
            <button
              onClick={handleUseOriginal}
              className="flex-1 py-2 px-3 rounded-lg text-sm bg-slate-600 text-white hover:bg-slate-500"
              title={
                isUnbuyable(recommendation.selected.dmcNumber)
                  ? "Out of stock is temporary; this is not. The design will carry a color that cannot be kitted."
                  : undefined
              }
            >
              Use Anyway
            </button>
          </div>
        </div>
      )}

      {/* Color grid */}
      <div
        className="flex-1 overflow-y-auto p-2 min-h-0 max-h-[40vh] md:max-h-none overscroll-contain"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div className="grid grid-cols-5 gap-1">
          {filteredColors.map((color) => (
            <ColorSwatch
              key={color.dmcNumber}
              color={color}
              isCurrentColor={currentColor?.dmcNumber === color.dmcNumber}
              isReplaceFrom={replaceFrom?.dmcNumber === color.dmcNumber}
              isReplaceTo={replaceTo?.dmcNumber === color.dmcNumber}
              isRemoveTarget={removeColor?.dmcNumber === color.dmcNumber}
              isSelecting={selectingFor !== null || selectingRemove}
              selectingRemove={selectingRemove}
              selectingFor={selectingFor}
              isInStock={inStockSet.has(color.dmcNumber)}
              hasInventoryData={inStockSet.size > 0}
              unbuyable={isUnbuyable(color.dmcNumber)}
              restricted={isGated(color.dmcNumber)}
              onClick={() => handleColorClick(color)}
            />
          ))}
        </div>

        {filteredColors.length === 0 && (
          <p className="text-slate-500 dark:text-slate-400 text-center py-4 text-sm">
            {searchQuery ? "No colors found" : "No colors used yet"}
          </p>
        )}
      </div>
    </div>
  );
}
