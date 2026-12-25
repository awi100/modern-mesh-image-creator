"use client";

import React, { useState, useCallback, useEffect, useRef } from "react";
import { Download, Eye, ImagePlus, Scaling } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEditorStore } from "@/lib/store";
import { useAutoSave, readSaveState, changedSince } from "@/hooks/useAutoSave";
import { getDmcColorByNumber } from "@/lib/dmc-pearl-cotton";
import pako from "pako";
import { triggerSessionExpired, SESSION_RESTORED_EVENT } from "@/components/SessionExpiredModal";
import { noteServerVersion, discardOwnedQueuedEdits } from "@/lib/offline/queued-edits";
import { isIndexedDBAvailable } from "@/lib/offline";
import Tooltip from "@/components/Tooltip";
import { OfflineStatusIndicator } from "@/components/OfflineStatusIndicator";
import { useToast } from "@/components/Toast";
import { ThemeToggle } from "@/components/ThemeToggle";
import { bytesToBase64, layerDataForSave } from "@/lib/layer-persistence";

// Generate a small preview image as base64 data URL
function generatePreviewImage(
  grid: (string | null)[][],
  gridWidth: number,
  gridHeight: number
): string {
  const maxSize = 200; // Max dimension for preview
  const cellSize = Math.max(1, Math.min(
    Math.floor(maxSize / gridWidth),
    Math.floor(maxSize / gridHeight)
  ));

  const width = gridWidth * cellSize;
  const height = gridHeight * cellSize;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  // Fill background
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, width, height);

  // Draw pixels
  for (let y = 0; y < gridHeight; y++) {
    for (let x = 0; x < gridWidth; x++) {
      const dmcNumber = grid[y]?.[x];
      if (dmcNumber) {
        const color = getDmcColorByNumber(dmcNumber);
        if (color) {
          ctx.fillStyle = color.hex;
          ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
        }
      }
    }
  }

  return canvas.toDataURL("image/png", 0.8);
}

/** Dispatched on window to save the design, as the Save button does. */
export const SAVE_REQUEST_EVENT = "modernmesh:save-request";

interface HeaderProps {
  onShowImageImport: () => void;
  onShowCanvasResize: () => void;
  onShowExport: () => void;
  onShowTextDialog: () => void;
  onShowShapeDialog: () => void;
  onShowDesignPreview: () => void;
}

export default function Header({
  onShowImageImport,
  onShowCanvasResize,
  onShowExport,
  onShowTextDialog,
  onShowShapeDialog,
  onShowDesignPreview,
}: HeaderProps) {
  const router = useRouter();

  const {
    designId,
    designName,
    folderId,
    isDraft,
    widthInches,
    heightInches,
    meshCount,
    gridWidth,
    gridHeight,
    flattenLayers,
    stitchType,
    bufferPercent,
    referenceImageUrl,
    referenceImageOpacity,
    isDirty,
    setDesignInfo,
    markClean,
    setLastSavedAt,
    setAutoSaveStatus,
  } = useEditorStore();

  const [saving, setSaving] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [tempName, setTempName] = useState(designName);

  const { showToast } = useToast();

  // Auto-save hook
  const { autoSaveStatus, lastSavedAt, triggerSave } = useAutoSave();

  // The last Save was refused because the session had expired.
  const authFailedRef = useRef(false);

  const savingRef = useRef(false);

  const handleSave = useCallback(async () => {
    // Cmd+S twice on a new design would create it twice
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    // What this save covers; anything edited while it is in flight is not in it.
    const covered = readSaveState();

    try {
      // The flat grid is the design everything else reads; the layers go
      // beside it so they are still separate when the design is reopened.
      // Both read in the same tick, so they describe the same picture.
      const grid = flattenLayers();
      const { layers, activeLayerIndex } = useEditorStore.getState();
      const layerData = layerDataForSave(layers, activeLayerIndex);

      // Compress pixel data
      const pixelDataJson = JSON.stringify(grid);
      const compressed = pako.deflate(pixelDataJson);
      // Chunked: one spread of every byte throws past 65,536 arguments in Safari.
      const base64 = bytesToBase64(compressed);

      // Generate preview image
      const previewImageUrl = generatePreviewImage(grid, gridWidth, gridHeight);

      const body = {
        name: designName,
        folderId,
        isDraft,
        widthInches,
        heightInches,
        meshCount,
        gridWidth,
        gridHeight,
        pixelData: base64,
        layerData,
        previewImageUrl,
        stitchType,
        bufferPercent,
        referenceImageUrl,
        referenceImageOpacity,
      };

      const url = designId ? `/api/designs/${designId}` : "/api/designs";
      const method = designId ? "PUT" : "POST";

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("[Manual save] Server error:", {
          status: response.status,
          statusText: response.statusText,
          designId,
          designName,
          gridWidth,
          gridHeight,
          errorResponse: errorText,
        });

        // If unauthorized (401), trigger session expired modal
        if (response.status === 401) {
          authFailedRef.current = true;
          triggerSessionExpired();
          throw new Error("Session expired - please sign in again");
        }

        throw new Error(`Failed to save: ${response.status} ${response.statusText}`);
      }

      authFailedRef.current = false;
      const data = await response.json();
      // An offline save made after this one is sent back with this version.
      noteServerVersion(data.id, data.version);
      if (isIndexedDBAvailable()) {
        discardOwnedQueuedEdits(data.id).catch((e) =>
          console.warn("[Manual save] Could not clear queued edits:", e)
        );
      }

      if (!designId) {
        setDesignInfo({ designId: data.id });
        // Change the address without navigating. router.replace mounted the
        // /design/[id] page, whose load treats this as opening a saved design:
        // it wiped the undo history, switched to Pan, reset the colour, and
        // reloaded the grid from this save, dropping any stroke drawn while it
        // was in flight. Every save after this reads the id from the store.
        window.history.replaceState(null, "", `/design/${data.id}`);
      }

      setLastSavedAt(new Date());
      // An earlier auto-save failure is resolved by this save.
      if (useEditorStore.getState().autoSaveStatus === 'error') setAutoSaveStatus('idle');
      // The id this save just gave a new design is not an edit: compared as
      // one, every first save was followed by a second full save.
      if (changedSince(designId ? covered : { ...covered, designId: data.id })) {
        // Edited while saving: those edits are in no save yet. Hand them to
        // auto-save rather than marking the design clean.
        triggerSave();
      } else {
        markClean();
      }
    } catch (error) {
      console.error("[Manual save] Error:", error);
      // Don't show toast for session expired - the modal handles it
      if (error instanceof Error && !error.message.includes("Session expired")) {
        showToast("Failed to save. Please try again.", "error");
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [
    designId,
    designName,
    folderId,
    isDraft,
    widthInches,
    heightInches,
    meshCount,
    gridWidth,
    gridHeight,
    flattenLayers,
    stitchType,
    bufferPercent,
    referenceImageUrl,
    referenceImageOpacity,
    setDesignInfo,
    markClean,
    setLastSavedAt,
    setAutoSaveStatus,
    triggerSave,
    router,
  ]);

  // Signing in again sends a Save the expired session refused. Auto-save
  // retries its own saves, but not this one: a new design has no id to
  // auto-save to, and the dialog says the changes will be saved once you
  // sign in, so leaving it unsent lost them.
  const handleSaveRef = useRef(handleSave);
  useEffect(() => {
    handleSaveRef.current = handleSave;
  }, [handleSave]);
  useEffect(() => {
    const onRestored = () => {
      if (!authFailedRef.current) return;
      authFailedRef.current = false;
      void handleSaveRef.current();
    };
    // Cmd+S, sent by the editor's key handler. Auto-save does not cover a new
    // design until it has been saved once.
    const onSaveRequest = () => void handleSaveRef.current();
    window.addEventListener(SESSION_RESTORED_EVENT, onRestored);
    window.addEventListener(SAVE_REQUEST_EVENT, onSaveRequest);
    return () => {
      window.removeEventListener(SESSION_RESTORED_EVENT, onRestored);
      window.removeEventListener(SAVE_REQUEST_EVENT, onSaveRequest);
    };
  }, []);

  const handleNameSubmit = () => {
    setDesignInfo({ designName: tempName });
    setEditingName(false);
  };

  return (
    <header className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-2 md:px-4 py-2 md:py-3 safe-area-top">
      <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-2">
        {/* Left side - Logo and name */}
        <div className="flex items-center gap-2 md:gap-4 min-w-0 basis-full md:basis-0 flex-1">
          <Tooltip label="Home" position="bottom">
            <button
              onClick={() => router.push("/")}
              className="flex-shrink-0 flex items-center gap-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              <div className="w-10 h-10 md:w-8 md:h-8 border border-slate-300 dark:border-slate-600 rounded-lg flex items-center justify-center">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                </svg>
              </div>
            </button>
          </Tooltip>

          {/* Design name */}
          <div className="min-w-0 flex-1 flex items-center gap-2 md:block">
            {editingName ? (
              <input
                type="text"
                value={tempName}
                onChange={(e) => setTempName(e.target.value)}
                onBlur={handleNameSubmit}
                onKeyDown={(e) => e.key === "Enter" && handleNameSubmit()}
                aria-label="Design name"
                className="w-full min-w-0 px-2 py-2 md:py-1 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
                autoFocus
              />
            ) : (
              <button
                onClick={() => {
                  setTempName(designName);
                  setEditingName(true);
                }}
                className="text-slate-900 dark:text-white text-sm md:text-base font-medium hover:underline underline-offset-4 flex items-center gap-1 truncate max-w-full min-h-10 md:min-h-0 touch-manipulation"
              >
                <h1 className="truncate">{designName}</h1>
                {isDirty && <span className="text-rose-700 dark:text-rose-400 flex-shrink-0">•</span>}
              </button>
            )}
            <div className="flex items-center gap-2 flex-shrink-0">
              <span className="font-mono text-slate-500 dark:text-slate-400 text-xs whitespace-nowrap hidden sm:block md:hidden lg:block">
                {widthInches}&quot; × {heightInches}&quot; @ {meshCount} mesh
              </span>
              {/* Draft toggle */}
              <button
                onClick={() => setDesignInfo({ isDraft: !isDraft })}
                aria-label={isDraft ? "Draft. Mark as complete" : "Complete. Mark as draft"}
                className={`px-3 h-10 md:px-2 md:h-auto md:py-0.5 rounded text-xs font-medium transition-colors touch-manipulation ${
                  isDraft
                    ? "border border-slate-900 dark:border-white text-slate-900 dark:text-white"
                    : "border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 hover:border-slate-500"
                }`}
                title={isDraft ? "Click to mark as complete" : "Click to mark as draft"}
              >
                {isDraft ? "Draft" : "Complete"}
              </button>
            </div>
          </div>
        </div>

        {/* Right side - Actions. On a phone they are a row of their own that
            scrolls sideways, with Save always in view. */}
        <div className="flex items-center gap-1 lg:gap-2 w-full md:w-auto flex-shrink-0 overflow-x-auto md:overflow-visible">
          {/* Show icons on mobile, text on desktop */}
          {designId && (
            <Tooltip label="Kit" position="bottom">
              <Link
                href={`/design/${designId}/kit`}
                className="flex items-center justify-center min-w-10 min-h-10 md:min-w-0 md:min-h-0 p-2 lg:px-2 lg:py-1.5 xl:px-3 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-sm touch-manipulation flex items-center"
              >
                <span className="lg:hidden">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                  </svg>
                </span>
                <span className="hidden lg:inline">Kit</span>
              </Link>
            </Tooltip>
          )}
          <Tooltip label="Text" position="bottom">
            <button
              onClick={onShowTextDialog}
              className="flex items-center justify-center min-w-10 min-h-10 md:min-w-0 md:min-h-0 p-2 lg:px-2 lg:py-1.5 xl:px-3 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-sm touch-manipulation"
            >
              <span className="lg:hidden">Aa</span>
              <span className="hidden lg:inline">Text</span>
            </button>
          </Tooltip>
          <Tooltip label="Shapes" position="bottom">
            <button
              onClick={onShowShapeDialog}
              className="flex items-center justify-center min-w-10 min-h-10 md:min-w-0 md:min-h-0 p-2 lg:px-2 lg:py-1.5 xl:px-3 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-sm touch-manipulation"
            >
              <span className="lg:hidden">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                </svg>
              </span>
              <span className="hidden lg:inline">Shapes</span>
            </button>
          </Tooltip>
          <Tooltip label="Import" position="bottom">
            <button
              onClick={onShowImageImport}
              className="flex items-center justify-center min-w-10 min-h-10 md:min-w-0 md:min-h-0 p-2 lg:px-2 lg:py-1.5 xl:px-3 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-sm touch-manipulation"
            >
              <ImagePlus className="w-4 h-4 lg:hidden" aria-hidden="true" />
              <span className="hidden lg:inline">Import</span>
            </button>
          </Tooltip>
          <Tooltip label="Resize" position="bottom">
            <button
              onClick={onShowCanvasResize}
              className="flex items-center justify-center min-w-10 min-h-10 md:min-w-0 md:min-h-0 p-2 lg:px-2 lg:py-1.5 xl:px-3 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-sm touch-manipulation"
            >
              <Scaling className="w-4 h-4 lg:hidden" aria-hidden="true" />
              <span className="hidden lg:inline">Resize</span>
            </button>
          </Tooltip>
          <Tooltip label="Export" position="bottom">
            <button
              onClick={onShowExport}
              className="flex items-center justify-center min-w-10 min-h-10 md:min-w-0 md:min-h-0 p-2 lg:px-2 lg:py-1.5 xl:px-3 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-sm touch-manipulation"
            >
              <Download className="w-4 h-4 lg:hidden" aria-hidden="true" />
              <span className="hidden lg:inline">Export</span>
            </button>
          </Tooltip>
          <Tooltip label="Preview" position="bottom">
            <button
              onClick={onShowDesignPreview}
              className="flex items-center justify-center min-w-10 min-h-10 md:min-w-0 md:min-h-0 p-2 lg:px-2 lg:py-1.5 xl:px-3 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-sm touch-manipulation"
            >
              <Eye className="w-4 h-4 lg:hidden" aria-hidden="true" />
              <span className="hidden lg:inline">Preview</span>
            </button>
          </Tooltip>

          {/* Offline status indicator */}
          <div className="hidden sm:block">
            <OfflineStatusIndicator showText={false} className="px-2" />
          </div>

          {/* Auto-save status indicator - fixed width to prevent layout shift */}
          {designId && (
            // A failed save shows at every width: on a phone the status is
            // otherwise hidden, and a failure that keeps retrying must not be.
            <div
              className={`${autoSaveStatus === 'error' ? 'flex' : 'hidden sm:flex'} items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 w-20 justify-end`}
              role="status"
              title={autoSaveStatus === 'error' ? "Your latest changes aren't saved yet. Retrying automatically; keep this tab open." : undefined}
            >
              {autoSaveStatus === 'saving' && (
                <>
                  <svg className="w-3 h-3 animate-spin flex-shrink-0" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  <span>Saving</span>
                </>
              )}
              {autoSaveStatus === 'saved' && (
                <>
                  <svg className="w-3 h-3 text-green-700 dark:text-green-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  <span>Saved</span>
                </>
              )}
              {autoSaveStatus === 'error' && (
                <>
                  <svg className="w-3 h-3 text-red-700 dark:text-red-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span className="text-red-700 dark:text-red-400 whitespace-nowrap">Not saved</span>
                </>
              )}
              {autoSaveStatus === 'idle' && lastSavedAt && !isDirty && (
                <span>Saved</span>
              )}
            </div>
          )}

          <ThemeToggle />
          <button
            onClick={handleSave}
            disabled={saving || autoSaveStatus === 'saving'}
            className="sticky right-0 ml-auto md:static min-h-10 md:min-h-0 px-3 md:px-4 py-1.5 bg-rose-900 text-white rounded-lg hover:bg-rose-950 disabled:opacity-50 text-sm font-medium touch-manipulation"
          >
            {saving || autoSaveStatus === 'saving' ? "..." : designId ? "Save" : "Save"}
          </button>
        </div>
      </div>
    </header>
  );
}
