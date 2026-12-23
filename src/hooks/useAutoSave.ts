"use client";

import { useEffect, useRef, useCallback } from "react";
import { useEditorStore } from "@/lib/store";
import { getDmcColorByNumber } from "@/lib/dmc-pearl-cotton";
import { triggerSessionExpired, SESSION_RESTORED_EVENT } from "@/components/SessionExpiredModal";
import pako from "pako";
import { bytesToBase64, layerDataForSave } from "@/lib/layer-persistence";
import {
  isIndexedDBAvailable,
  getOfflineDesign,
  updateOfflineDesign,
  createOfflineDesign,
  importDesignFromServer,
  addToSyncQueue,
  discardQueuedUpdates,
  isOnline,
  processQueue,
} from "@/lib/offline";
import {
  knownServerVersion,
  noteServerVersion,
  claimQueueItem,
  ownedQueueItems,
} from "@/lib/offline/queued-edits";
import { beginLeaveSave, type LeaveSave } from "@/lib/leave-save";

const AUTO_SAVE_DELAY = 3000; // 3 seconds after last change
const MAX_RETRIES = 5;
const INITIAL_RETRY_DELAY = 1000; // 1 second, doubles each retry
// After the quick retries run out, keep trying at this pace (and whenever
// the browser comes back online) until a save lands.
const SLOW_RETRY_DELAY = 60_000;

// Generate a small preview image as base64 data URL
function generatePreviewImage(
  grid: (string | null)[][],
  gridWidth: number,
  gridHeight: number
): string {
  const maxSize = 400;
  const cellSize = Math.max(2, Math.min(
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

  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, width, height);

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

// Compress grid data to Uint8Array for IndexedDB storage
function compressGridToBytes(grid: (string | null)[][]): Uint8Array {
  const pixelDataJson = JSON.stringify(grid);
  return pako.deflate(pixelDataJson);
}

// Compress grid data to base64 string for server API
function compressGridToBase64(grid: (string | null)[][]): string {
  const compressed = compressGridToBytes(grid);
  // Chunked: spreading every byte into one call throws a RangeError past
  // 65,536 arguments in Safari, which a large photo-derived design reaches.
  return bytesToBase64(compressed);
}

/**
 * Everything a save writes, read from the store at one instant. A save is
 * built from this rather than from the values captured when the hook last
 * rendered: a retry fires from a timer, and a closure from before a resize
 * would save the new grid with the old dimensions.
 */
export function readSaveState() {
  const s = useEditorStore.getState();
  return {
    designId: s.designId,
    designName: s.designName,
    folderId: s.folderId,
    isDraft: s.isDraft,
    widthInches: s.widthInches,
    heightInches: s.heightInches,
    meshCount: s.meshCount,
    gridWidth: s.gridWidth,
    gridHeight: s.gridHeight,
    stitchType: s.stitchType,
    bufferPercent: s.bufferPercent,
    referenceImageUrl: s.referenceImageUrl,
    referenceImageOpacity: s.referenceImageOpacity,
    layers: s.layers,
    activeLayerIndex: s.activeLayerIndex,
  };
}
type SaveState = ReturnType<typeof readSaveState>;

/**
 * Whether anything a save covers changed after it was read. Layers are
 * compared by reference: every edit replaces the array. A save used to mark
 * the design clean when it landed even if a stroke had been drawn while it
 * was in flight, so that stroke was in no save and the header said "Saved".
 */
export function changedSince(before: SaveState): boolean {
  const now = readSaveState();
  return (Object.keys(before) as (keyof SaveState)[]).some((k) => !Object.is(before[k], now[k]));
}

/**
 * Everything one save sends, read from the store at one instant. Separate
 * from sending it, so a save can be read while the editor is still on
 * screen and sent after it has closed.
 */
function prepareSave() {
  const st = readSaveState();
  // Flatten all layers for storage, and keep the layers themselves beside
  // the flat grid so they survive closing the design. Both come from the
  // same read of the store, so they describe the same picture.
  const grid = useEditorStore.getState().flattenLayers();
  const layerData = layerDataForSave(st.layers, st.activeLayerIndex);
  const base64 = compressGridToBase64(grid);
  const previewImageUrl = generatePreviewImage(grid, st.gridWidth, st.gridHeight);
  const body = {
    name: st.designName,
    folderId: st.folderId,
    isDraft: st.isDraft,
    widthInches: st.widthInches,
    heightInches: st.heightInches,
    meshCount: st.meshCount,
    gridWidth: st.gridWidth,
    gridHeight: st.gridHeight,
    pixelData: base64,
    layerData,
    previewImageUrl,
    stitchType: st.stitchType,
    bufferPercent: st.bufferPercent,
    referenceImageUrl: st.referenceImageUrl,
    referenceImageOpacity: st.referenceImageOpacity,
  };
  // The server version this picture was made on, when it is sent after the
  // editor has closed (set on its first send): see performSave.
  return { st, grid, base64, previewImageUrl, body, baseVersion: undefined as number | undefined };
}
type PreparedSave = ReturnType<typeof prepareSave>;

/** The server refused a save made on an older version (409). */
class OutOfDateError extends Error {}
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export function useAutoSave() {
  const {
    designId,
    isDirty,
    markClean,
    setAutoSaveStatus,
    setLastSavedAt,
    autoSaveStatus,
    lastSavedAt,
  } = useEditorStore();

  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const retryTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const slowRetryRef = useRef<NodeJS.Timeout | null>(null);
  const isSavingRef = useRef(false);
  const retryCountRef = useRef(0);
  const offlineIdRef = useRef<string | null>(null);
  // Timers call the latest performSave through this, never a stale closure.
  const performSaveRef = useRef<(isRetry?: boolean, prepared?: PreparedSave) => Promise<void>>(async () => {});
  // The editor has closed (Home, the Kit page, Back). Saves still finish.
  const unmountedRef = useRef(false);
  // A request is on its way (isSavingRef also covers waiting to retry).
  const inFlightRef = useRef(false);
  // What the editor held when it closed, if a save was on its way then:
  // sent after that one lands, so an older save can never land last.
  const leaveSaveRef = useRef<PreparedSave | null>(null);
  // The saves sent after the editor closed, so opening the design again
  // waits for them (leave-save.ts).
  const leaveRef = useRef<LeaveSave | null>(null);

  // Save to IndexedDB (always succeeds locally)
  const saveToIndexedDB = useCallback(async (
    st: SaveState,
    grid: (string | null)[][],
    previewImageUrl: string
  ): Promise<string | null> => {
    if (!isIndexedDBAvailable()) {
      console.log("[Auto-save] IndexedDB not available, skipping offline storage");
      return null;
    }

    try {
      const pixelData = compressGridToBytes(grid);

      // The offline record of THIS design. The ref is a cache of it, and is
      // checked: it used to keep the previous design's record when the next
      // one had none on this device, so that design's saves were written
      // into the previous design's record, and an offline one was queued
      // under it. The replay then sent one design's picture to the other.
      let offlineDesign = offlineIdRef.current
        ? await getOfflineDesign(offlineIdRef.current)
        : null;
      if (offlineDesign && offlineDesign.serverId !== st.designId) offlineDesign = null;
      if (!offlineDesign && st.designId) {
        const found = await getOfflineDesign(st.designId);
        offlineDesign = found && found.serverId === st.designId ? found : null;
      }
      // Cache it only for the design on screen.
      const onScreen = useEditorStore.getState().designId === st.designId;

      if (offlineDesign) {
        // Update existing offline design
        await updateOfflineDesign(offlineDesign.id, {
          name: st.designName,
          pixelData,
          widthInches: st.widthInches,
          heightInches: st.heightInches,
          meshCount: st.meshCount,
          previewImageUrl,
          isDraft: st.isDraft,
          folderId: st.folderId,
        });
        if (onScreen) offlineIdRef.current = offlineDesign.id;
        console.log("[Auto-save] Updated IndexedDB:", offlineDesign.id);
        return offlineDesign.id;
      } else {
        // Create new offline design
        const newDesign = await createOfflineDesign({
          serverId: st.designId || null,
          name: st.designName,
          pixelData,
          widthInches: st.widthInches,
          heightInches: st.heightInches,
          meshCount: st.meshCount,
          totalSold: 0,
          kitsReady: 0,
          canvasPrinted: 0,
          previewImageUrl,
          isDraft: st.isDraft,
          folderId: st.folderId,
          tags: [],
        });
        if (onScreen) offlineIdRef.current = newDesign.id;
        console.log("[Auto-save] Created in IndexedDB:", newDesign.id);
        return newDesign.id;
      }
    } catch (error) {
      console.error("[Auto-save] IndexedDB error:", error);
      return null;
    }
  }, []);

  // Queue for server sync
  const queueForSync = useCallback(async (
    offlineId: string,
    designId: string,
    body: Record<string, unknown>,
    madeOn?: number
  ) => {
    if (!isIndexedDBAvailable()) return;

    try {
      const offlineDesign = await getOfflineDesign(offlineId);
      if (!offlineDesign) return;

      const operation = offlineDesign.serverId ? "update" : "create";
      // The server version these offline edits were made on top of. The
      // replay sends it back, and the server refuses (409, conflict dialog)
      // if the design has been saved since, instead of overwriting newer
      // work with this older snapshot. The version the editor last saw, not
      // the record's: that moves only when an auto-save in this tab lands,
      // so after opening the design or pressing Save it was stale, and the
      // replay was refused as a conflict it was not.
      // A save sent after the editor closed carries its own: by now the
      // editor may have been opened again, at a newer version.
      const base = madeOn ?? knownServerVersion(designId) ?? offlineDesign.serverVersion;
      const payload = operation === "update" && base != null
        ? { ...body, expectedVersion: base }
        : body;

      // Merge only into an item whose content the editor holds.
      const item = await addToSyncQueue(operation, offlineId, payload, ownedQueueItems());
      claimQueueItem(item.id);
      console.log("[Auto-save] Queued for sync:", { operation, offlineId });

      // If online, trigger sync immediately
      if (isOnline()) {
        // Don't await - let it sync in background
        processQueue().catch(console.error);
      }
    } catch (error) {
      console.error("[Auto-save] Failed to queue for sync:", error);
    }
  }, []);

  /** Mark saved, unless the design changed while the save was in flight. */
  const settle = useCallback((covered: SaveState) => {
    if (unmountedRef.current) {
      // The editor has closed. Mark the design saved only if the store still
      // holds exactly what was saved, not another design opened since.
      if (!changedSince(covered)) {
        markClean();
        setAutoSaveStatus('idle');
      }
      return;
    }
    setLastSavedAt(new Date());
    if (changedSince(covered)) {
      // Stay dirty: the newer edits are in no save yet. isDirty never flips,
      // so the debounce effect will not fire again by itself; schedule it.
      setAutoSaveStatus('idle');
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => performSaveRef.current(), AUTO_SAVE_DELAY);
      return;
    }
    markClean();
    setAutoSaveStatus('saved');
    setTimeout(() => {
      if (useEditorStore.getState().autoSaveStatus === 'saved') setAutoSaveStatus('idle');
    }, 2000);
  }, [markClean, setAutoSaveStatus, setLastSavedAt]);

  const performSave = useCallback(async (isRetry = false, prepared?: PreparedSave) => {
    void isRetry;
    // Only existing designs auto-save; a new one is created by the Save
    // button. A save passed in was prepared when the editor closed: it is
    // sent as it is, never re-read from the store, which may by then hold
    // another design.
    if (!prepared && (!useEditorStore.getState().designId || isSavingRef.current)) {
      return;
    }
    const save = prepared ?? prepareSave();
    const { st, grid, base64, previewImageUrl } = save;
    if (!st.designId) return;
    // Sent after the editor has closed: on leaving, or a retry of that.
    const afterClose = !!prepared && unmountedRef.current;
    let body: Record<string, unknown> = save.body;
    if (afterClose) {
      // Sent with the version it was made on, fixed at its first send, so it
      // can never land on top of a newer save: the design opened again, or
      // changed on the colours page. It used to be sent bare, so a retry
      // could write this older picture over everything saved since.
      if (save.baseVersion === undefined) save.baseVersion = knownServerVersion(st.designId);
      if (typeof save.baseVersion === "number") body = { ...body, expectedVersion: save.baseVersion };
    }
    const finishLeave = () => {
      if (!afterClose) return;
      leaveRef.current?.finish();
      leaveRef.current = null;
    };
    let offlineId: string | null = null;
    // After the editor has closed, the header belongs to whatever opened
    // next: report only while the store still holds this design.
    const setStatus = (status: SaveStatus) => {
      if (!unmountedRef.current || useEditorStore.getState().designId === st.designId) {
        setAutoSaveStatus(status);
      }
    };

    isSavingRef.current = true;
    inFlightRef.current = true;
    if (slowRetryRef.current) {
      clearTimeout(slowRetryRef.current);
      slowRetryRef.current = null;
    }
    setStatus('saving');

    try {

      // STEP 1: Always save to IndexedDB first (fast, reliable)
      offlineId = await saveToIndexedDB(st, grid, previewImageUrl);

      // STEP 2: Check if online
      if (!isOnline()) {
        // Offline - queue for later sync
        if (offlineId) {
          await queueForSync(offlineId, st.designId, save.body, save.baseVersion);
          console.log("[Auto-save] Saved offline, will sync when online");
          settle(st);
        } else {
          // Nowhere to keep it: say so rather than "Saved".
          setStatus('error');
        }
        retryCountRef.current = 0;
        finishLeave();
        return;
      }

      // STEP 3: Online - try to save to server
      console.log("[Auto-save] Sending:", {
        designId: st.designId,
        name: st.designName,
        gridWidth: st.gridWidth,
        gridHeight: st.gridHeight,
        pixelDataSize: base64.length,
        hasPreview: !!previewImageUrl,
      });

      const response = await fetch(`/api/designs/${st.designId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error("[Auto-save] Server error:", {
          status: response.status,
          statusText: response.statusText,
          designId: st.designId,
          designName: st.designName,
          gridWidth: st.gridWidth,
          gridHeight: st.gridHeight,
          errorResponse: errorText,
          retryCount: retryCountRef.current,
        });

        // If unauthorized (401), trigger session expired modal
        if (response.status === 401) {
          triggerSessionExpired();
          retryCountRef.current = 0;
          throw new Error("Session expired - please sign in again");
        }
        if (response.status === 409 && afterClose) {
          throw new OutOfDateError("Saved since this was made");
        }

        throw new Error(`Auto-save failed: ${response.status} ${response.statusText}`);
      }

      // Verify the response
      const savedDesign = await response.json();
      noteServerVersion(st.designId, savedDesign.version);
      console.log("[Auto-save] Server response:", {
        id: savedDesign.id,
        name: savedDesign.name,
        updatedAt: savedDesign.updatedAt,
      });

      // Update IndexedDB with server confirmation
      if (offlineId && isIndexedDBAvailable()) {
        try {
          await importDesignFromServer({
            id: savedDesign.id,
            name: savedDesign.name,
            pixelData: compressGridToBytes(grid),
            widthInches: savedDesign.widthInches,
            heightInches: savedDesign.heightInches,
            meshCount: savedDesign.meshCount,
            totalSold: savedDesign.totalSold || 0,
            kitsReady: savedDesign.kitsReady || 0,
            canvasPrinted: savedDesign.canvasPrinted || 0,
            previewImageUrl: savedDesign.previewImageUrl,
            isDraft: savedDesign.isDraft,
            folderId: savedDesign.folderId,
            version: savedDesign.version || 1,
          });
          // This save carries the live design, so the edits this editor
          // queued while offline, or opened from the queue, are now on the
          // server inside it. Replaying them later would write an older
          // snapshot over this one. Others are not in it, and stay.
          await discardQueuedUpdates(offlineId, ownedQueueItems());
        } catch (dbError) {
          console.warn("[Auto-save] Failed to update IndexedDB after server save:", dbError);
        }
      }

      // Success! Clear retry state
      retryCountRef.current = 0;
      console.log("[Auto-save] Success", { designId: st.designId, designName: st.designName });
      settle(st);
      finishLeave();
    } catch (error) {
      console.error("[Auto-save] Error:", error);

      // Retry with exponential backoff (except for auth errors)
      const isAuthError = error instanceof Error && error.message.includes("Session expired");

      if (unmountedRef.current) {
        // The editor has closed: retry this same save a few times, unless a
        // newer one is waiting to go (leaveSaveRef, sent below), it was
        // refused as out of date, or the design has been opened again and is
        // waiting for it (hurried). No slow retry: nothing is on screen to
        // show it is still trying.
        const outOfDate = error instanceof OutOfDateError;
        const hurried = leaveRef.current?.hurried ?? false;
        if (
          !leaveSaveRef.current && !isAuthError && !outOfDate && !hurried &&
          retryCountRef.current < MAX_RETRIES
        ) {
          retryCountRef.current++;
          const retryDelay = INITIAL_RETRY_DELAY * Math.pow(2, retryCountRef.current - 1);
          const retryNow = () => {
            isSavingRef.current = false;
            performSaveRef.current(true, save);
          };
          retryTimeoutRef.current = setTimeout(retryNow, retryDelay);
          leaveRef.current?.waitRetry(retryNow, retryTimeoutRef.current);
        } else {
          if (!leaveSaveRef.current) {
            // Out of retries, signed out, or saved since: never dropped.
            // Queued with the version it was made on, so it replays when it
            // can, opens in the editor the next time the design does, or,
            // if the design changed since, comes up in the conflict dialog.
            // It was given up with a line in the console nobody reads.
            console.error("[Auto-save] Not saved after leaving the editor; queued", { designId: st.designId });
            if (offlineId) {
              await queueForSync(offlineId, st.designId, save.body, save.baseVersion);
            }
            finishLeave();
          }
          retryCountRef.current = 0;
        }
      } else if (!isAuthError && retryCountRef.current < MAX_RETRIES) {
        retryCountRef.current++;
        const retryDelay = INITIAL_RETRY_DELAY * Math.pow(2, retryCountRef.current - 1);

        console.log(`[Auto-save] Scheduling retry ${retryCountRef.current}/${MAX_RETRIES} in ${retryDelay}ms`);
        setStatus('error');

        // Clear any existing retry timeout
        if (retryTimeoutRef.current) {
          clearTimeout(retryTimeoutRef.current);
        }

        retryTimeoutRef.current = setTimeout(() => {
          isSavingRef.current = false;
          performSaveRef.current(true);
        }, retryDelay);
      } else {
        // Out of quick retries, or signed out. The design is NOT saved to the
        // server. It used to be marked clean and "Saved" whenever any copy
        // existed in IndexedDB — but that copy is never queued or synced,
        // and the design opens from the server, so the work was lost while
        // the header said Saved. Stay dirty, keep showing the error (the
        // unsaved dot shows on phones, where the status text is hidden), and
        // keep trying: slowly, and as soon as the browser is back online.
        console.error(`[Auto-save] Not saved after ${MAX_RETRIES} retries; still trying every ${SLOW_RETRY_DELAY / 1000}s`);
        setStatus('error');
        retryCountRef.current = 0;
        if (!isAuthError) {
          if (slowRetryRef.current) clearTimeout(slowRetryRef.current);
          slowRetryRef.current = setTimeout(() => {
            slowRetryRef.current = null;
            performSaveRef.current(true);
          }, SLOW_RETRY_DELAY);
        }
      }
    } finally {
      inFlightRef.current = false;
      if (retryCountRef.current === 0) {
        isSavingRef.current = false;
      }
      // The editor closed while this save was on its way: now send what it
      // held when it closed.
      const leaving = leaveSaveRef.current;
      if (unmountedRef.current && leaving) {
        leaveSaveRef.current = null;
        retryCountRef.current = 0;
        isSavingRef.current = false;
        void performSaveRef.current(false, leaving);
      }
    }
  }, [
    setAutoSaveStatus,
    saveToIndexedDB,
    queueForSync,
    settle,
  ]);

  useEffect(() => {
    performSaveRef.current = performSave;
  }, [performSave]);

  // The offline record of the design on screen. Cleared first: the store is
  // not reset between designs, and when the next design had no record on
  // this device the previous design's stayed here (see saveToIndexedDB).
  useEffect(() => {
    offlineIdRef.current = null;
    if (!designId) return;
    let current = true;
    getOfflineDesign(designId).then((design) => {
      if (current && design && design.serverId === designId) {
        offlineIdRef.current = design.id;
      }
    }).catch(console.error);
    return () => {
      current = false;
    };
  }, [designId]);

  // Debounced auto-save effect
  useEffect(() => {
    // Only trigger auto-save if dirty and we have a design ID
    if (!isDirty || !designId) {
      return;
    }

    // Clear any existing timeout
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    // Set a new timeout for auto-save
    timeoutRef.current = setTimeout(() => {
      performSaveRef.current();
    }, AUTO_SAVE_DELAY);

    // Cleanup on unmount or when dependencies change
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, [isDirty, designId]);

  // A save that failed is retried the moment the connection comes back, or
  // the session does. A 401 stops the retries, and signing in again from the
  // session-expired dialog used to only close it: the header said "Not saved"
  // until a manual Save, and leaving through Home lost every edit since.
  useEffect(() => {
    const retry = () => {
      const { isDirty: dirty, autoSaveStatus: status } = useEditorStore.getState();
      if (dirty && status === 'error' && !isSavingRef.current) {
        performSaveRef.current(true);
      }
    };
    window.addEventListener('online', retry);
    window.addEventListener(SESSION_RESTORED_EVENT, retry);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener(SESSION_RESTORED_EVENT, retry);
    };
  }, []);

  // Closing the tab with unsaved changes asks first. Auto-save waits 3s
  // after the last change, and a failed save keeps the design unsaved.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (useEditorStore.getState().isDirty || isSavingRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Leaving the editor (Home, the Kit page, Back) saves what is unsaved.
  // Unmounting used to clear the timers and nothing more, so a stroke made
  // less than 3s before leaving, or every edit since saves started failing,
  // was lost: beforeunload covers closing or reloading the tab, not moving
  // between the app's own pages.
  useEffect(() => {
    unmountedRef.current = false; // development mounts twice
    return () => {
      unmountedRef.current = true;
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
      }
      if (slowRetryRef.current) {
        clearTimeout(slowRetryRef.current);
      }
      const { designId: id, isDirty: dirty } = useEditorStore.getState();
      if (!id || !dirty) return;
      let leaving: PreparedSave;
      try {
        // Read now: the store still holds this design, and the next page
        // may load another.
        leaving = prepareSave();
      } catch (error) {
        console.error("[Auto-save] Could not read the design on leaving:", error);
        return;
      }
      leaveRef.current = beginLeaveSave(id);
      if (inFlightRef.current) {
        leaveSaveRef.current = leaving;
        return;
      }
      retryCountRef.current = 0;
      isSavingRef.current = false;
      void performSaveRef.current(false, leaving);
    };
  }, []);

  return {
    autoSaveStatus,
    lastSavedAt,
    triggerSave: performSave,
    retryCount: retryCountRef.current,
  };
}
