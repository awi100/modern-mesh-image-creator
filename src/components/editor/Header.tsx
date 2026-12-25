"use client";

import React, { useState, useCallback, useEffect, useRef } from "react";
import { Download, Eye, ImagePlus, Scaling } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEditorStore } from "@/lib/store";
import { inches } from "@/lib/inches";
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
import { SAVE_REQUEST_EVENT, needsFirstSave, newDesignId, newDesignSaved } from "@/lib/first-save";
import { beginLeaveSave, pendingLeaveSave, type LeaveSave } from "@/lib/leave-save";
import { dropQueuedNewDesign, queueNewDesign, sendQueuedNewDesigns } from "@/lib/offline/new-designs";
import { mutate } from "swr";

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

/** Everything a save sends, as the store holds it now. */
function designBody() {
  const s = useEditorStore.getState();
  // The flat grid is the design everything else reads; the layers go beside
  // it so they are still separate when the design is reopened.
  const grid = s.flattenLayers();
  return {
    name: s.designName,
    folderId: s.folderId,
    isDraft: s.isDraft,
    widthInches: s.widthInches,
    heightInches: s.heightInches,
    meshCount: s.meshCount,
    gridWidth: s.gridWidth,
    gridHeight: s.gridHeight,
    // Chunked: one spread of every byte throws past 65,536 arguments in Safari.
    pixelData: bytesToBase64(pako.deflate(JSON.stringify(grid))),
    layerData: layerDataForSave(s.layers, s.activeLayerIndex),
    previewImageUrl: generatePreviewImage(grid, s.gridWidth, s.gridHeight),
    stitchType: s.stitchType,
    bufferPercent: s.bufferPercent,
    referenceImageUrl: s.referenceImageUrl,
    referenceImageOpacity: s.referenceImageOpacity,
  };
}

/** A new design's first save, with the id it will have (first-save.ts). */
function newDesignBody() {
  const body = designBody();
  // The server refuses a blank name, and nobody is there to be told.
  return { ...body, id: newDesignId(), name: body.name.trim() ? body.name : "Untitled Design" };
}
type NewDesign = ReturnType<typeof newDesignBody>;

function sendDesign(url: string, method: "POST" | "PUT", body: object) {
  return fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/** Create a new design, or finish creating it if an earlier try got there. */
async function createDesign(body: NewDesign): Promise<Response> {
  const response = await sendDesign("/api/designs", "POST", body);
  if (!response.ok) return response;
  const { alreadyExists } = await response.clone().json();
  // An earlier try landed and its answer was lost: this one may have more.
  return alreadyExists ? sendDesign(`/api/designs/${body.id}`, "PUT", body) : response;
}

/** The editor has closed on this new design: send it, or keep it to send later. */
async function sendAfterLeaving(body: NewDesign) {
  try {
    if (!(await createDesign(body)).ok) throw new Error("refused");
    await dropQueuedNewDesign(body.id);
    refreshDesignLists();
  } catch {
    await queueNewDesign(body);
    void sendQueuedNewDesigns();
  }
}

/** The home page may already be listing designs without the one just saved. */
function refreshDesignLists() {
  void mutate((key) => typeof key === "string" && key.startsWith("/api/designs"));
}

/** How long a first save waits for the one sent on leaving the same design. */
const LEAVE_SAVE_WAIT_MS = 20_000;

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
    isDraft,
    widthInches,
    heightInches,
    meshCount,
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

  // Settles when the save that is on its way is over, however it ends.
  const inFlightRef = useRef<Promise<void> | null>(null);

  // The editor has closed; a first save may still be on its way.
  const goneRef = useRef(false);
  // A new design's picture on closing, when that save did not have all of it.
  const lateBodyRef = useRef<NewDesign | null>(null);
  const coveredRef = useRef<ReturnType<typeof readSaveState> | null>(null);
  // Held from closing until that save is over, so opening the design again
  // waits for it (leave-save.ts).
  const leavingRef = useRef<LeaveSave | null>(null);

  const handleSave = useCallback(async () => {
    // Cmd+S twice on a new design would create it twice
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    let finished = () => {};
    inFlightRef.current = new Promise<void>((resolve) => (finished = resolve));
    let firstBody: NewDesign | null = null;
    coveredRef.current = null;

    try {
      const leaving = designId ? null : pendingLeaveSave(newDesignId());
      if (leaving) {
        // Back, then Forward: the save sent on leaving goes first, or it could
        // land on top of this one. Up to a limit, in case it hangs.
        await Promise.race([leaving, new Promise((r) => setTimeout(r, LEAVE_SAVE_WAIT_MS))]);
        if (goneRef.current) return; // sent on closing (the unmount effect)
      }
      // What this save covers; anything edited while it is in flight is not in it.
      // Read in the same tick as the body, so they describe the same picture.
      const covered = readSaveState();
      coveredRef.current = covered;

      const response = designId
        ? await sendDesign(`/api/designs/${designId}`, "PUT", designBody())
        : await createDesign((firstBody = newDesignBody()));

      if (!response.ok) {
        const errorText = await response.text();
        console.error("[Manual save] Server error:", {
          status: response.status,
          statusText: response.statusText,
          designId,
          designName: covered.designName,
          gridWidth: covered.gridWidth,
          gridHeight: covered.gridHeight,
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
        (firstBody ? dropQueuedNewDesign(firstBody.id) : discardOwnedQueuedEdits(data.id)).catch((e) =>
          console.warn("[Manual save] Could not clear queued edits:", e)
        );
      }

      if (goneRef.current) {
        // The editor closed while this was on its way, and the store may hold
        // another design by now: giving it this id would save that one over
        // this. Edits made to a new design after this was sent go on their
        // own; auto-save has sent any to a saved one.
        const late = lateBodyRef.current;
        lateBodyRef.current = null;
        if (late) await sendAfterLeaving(late);
        else if (firstBody) refreshDesignLists();
        return;
      }

      if (!designId) {
        setDesignInfo({ designId: data.id });
        newDesignSaved();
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
      if (goneRef.current) {
        // Nobody is here to press Save again: keep the new design and retry.
        const body = lateBodyRef.current ?? firstBody;
        lateBodyRef.current = null;
        if (body) await sendAfterLeaving(body);
        return;
      }
      // Don't show toast for session expired - the modal handles it
      if (error instanceof Error && !error.message.includes("Session expired")) {
        showToast(
          !designId && !navigator.onLine
            ? "You're offline. This design saves when you're back online."
            : "Failed to save. Please try again.",
          "error"
        );
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
      finished();
      leavingRef.current?.finish();
      leavingRef.current = null;
    }
  }, [
    designId,
    setDesignInfo,
    markClean,
    setLastSavedAt,
    setAutoSaveStatus,
    triggerSave,
    showToast,
  ]);

  // Closing the editor on a new design. Auto-save sends what is unsaved on
  // leaving, but only for a design that has an id.
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      const state = useEditorStore.getState();
      if (state.designId) return;
      if (savingRef.current && coveredRef.current) {
        if (changedSince(coveredRef.current)) lateBodyRef.current = newDesignBody();
        leavingRef.current = beginLeaveSave(newDesignId());
      } else if (needsFirstSave(state)) {
        const body = newDesignBody();
        // A tick later, and not if the editor is back: React's development
        // mode closes and reopens it once on opening.
        setTimeout(() => {
          if (!goneRef.current) return;
          const leaving = beginLeaveSave(body.id);
          void sendAfterLeaving(body).finally(() => leaving.finish());
        }, 0);
      }
    };
  }, []);

  // Home waits for a new design's first save, so the design is in the list it
  // opens. If it can't be saved, a second press leaves anyway.
  const leaveAnywayRef = useRef(false);
  const goHome = async () => {
    const unsaved = () => {
      const state = useEditorStore.getState();
      return !state.designId && (savingRef.current || needsFirstSave(state));
    };
    if (unsaved() && !leaveAnywayRef.current) {
      leaveAnywayRef.current = true;
      if (savingRef.current) await inFlightRef.current;
      else await handleSaveRef.current();
      if (goneRef.current || unsaved()) return;
    } else if (unsaved() && !navigator.onLine) {
      // Offline, going Home can turn into a full page load, which ends this
      // page before it can keep anything.
      if (await queueNewDesign(newDesignBody())) markClean();
    }
    router.push("/");
  };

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
              onClick={() => void goHome()}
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
                {inches(widthInches)}&quot; × {inches(heightInches)}&quot; @ {meshCount} mesh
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
