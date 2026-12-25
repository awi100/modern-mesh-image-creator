"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { processQueue, isIndexedDBAvailable } from "@/lib/offline";
import { ConflictResolutionDialog } from "@/components/ConflictResolutionDialog";
import { getDesignsBySyncStatus } from "@/lib/offline/designStore";
import { sendQueuedNewDesigns } from "@/lib/offline/new-designs";
import { addSyncListener } from "@/lib/offline/syncManager";
import { SESSION_RESTORED_EVENT } from "@/components/SessionExpiredModal";
import { mutate } from "swr";

export default function PWAProvider({ children }: { children: React.ReactNode }) {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  // Set only by "Refresh Now". sw.js claims every open page as soon as it
  // installs, on a first visit and on every update, so reloading on every
  // controller change reloaded pages nobody asked to reload, with the
  // update banner (which exists to ask) still on screen.
  const reloadOnTakeover = useRef(false);
  const [showConflictDialog, setShowConflictDialog] = useState(false);

  // Check for conflicts periodically
  useEffect(() => {
    if (!isIndexedDBAvailable()) return;

    const checkConflicts = async () => {
      try {
        const conflicts = await getDesignsBySyncStatus("conflict");
        if (conflicts.length > 0 && !showConflictDialog) {
          setShowConflictDialog(true);
        }
      } catch (error) {
        console.error("Failed to check conflicts:", error);
      }
    };

    // Check on mount
    checkConflicts();

    // Check every 30 seconds
    const interval = setInterval(checkConflicts, 30 * 1000);

    return () => clearInterval(interval);
  }, [showConflictDialog]);

  // A new design left before it could be saved is sent from any page. The
  // editor's own queue runs only while an editor is open, and until this one
  // is sent it is listed nowhere.
  useEffect(() => {
    const send = () => void sendQueuedNewDesigns();
    const unsubscribe = addSyncListener((event) => {
      if (event.type === "created") {
        void mutate((key) => typeof key === "string" && key.startsWith("/api/designs"));
      }
    });
    send();
    window.addEventListener("online", send);
    window.addEventListener(SESSION_RESTORED_EVENT, send);
    return () => {
      unsubscribe();
      window.removeEventListener("online", send);
      window.removeEventListener(SESSION_RESTORED_EVENT, send);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }

    let interval: ReturnType<typeof setInterval> | undefined;
    // An update check fails whenever the network does (offline, a deploy in
    // progress). That is harmless, the next check retries, but uncaught it is
    // reported as an error every five minutes.
    const checkForUpdate = (reg: ServiceWorkerRegistration) => {
      reg.update().catch(() => {});
    };

    const registerSW = async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js");
        setRegistration(reg);

        // Check for updates on page load
        checkForUpdate(reg);

        // Check for updates periodically (every 5 minutes)
        interval = setInterval(() => checkForUpdate(reg), 5 * 60 * 1000);

        // Listen for new service worker waiting
        reg.addEventListener("updatefound", () => {
          const newWorker = reg.installing;
          if (newWorker) {
            newWorker.addEventListener("statechange", () => {
              if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
                // New version available
                setUpdateAvailable(true);
              }
            });
          }
        });

        // Handle controller change (when new SW takes over)
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          if (reloadOnTakeover.current) window.location.reload();
        });

        // Listen for messages from service worker
        navigator.serviceWorker.addEventListener("message", async (event) => {
          if (event.data?.type === "SYNC_DESIGNS") {
            console.log("[PWAProvider] Received sync trigger from SW");
            // Trigger sync
            try {
              await processQueue();
            } catch (error) {
              console.error("[PWAProvider] Sync failed:", error);
            }
          }
        });
      } catch (error) {
        console.error("Service worker registration failed:", error);
      }
    };

    registerSW();
    return () => {
      if (interval) clearInterval(interval);
    };
  }, []);

  const handleRefresh = useCallback(() => {
    if (registration?.waiting) {
      // Tell the waiting service worker to skip waiting; reload once it has
      // taken over.
      reloadOnTakeover.current = true;
      registration.waiting.postMessage("skipWaiting");
    } else {
      // Already active (sw.js skips waiting on install): just reload.
      window.location.reload();
    }
  }, [registration]);

  const handleConflictResolved = useCallback(async () => {
    // Recheck for remaining conflicts
    try {
      const conflicts = await getDesignsBySyncStatus("conflict");
      if (conflicts.length === 0) {
        setShowConflictDialog(false);
      }
    } catch (error) {
      console.error("Failed to check remaining conflicts:", error);
    }
  }, []);

  return (
    <>
      {children}

      {/* Conflict resolution dialog */}
      <ConflictResolutionDialog
        isOpen={showConflictDialog}
        onClose={() => setShowConflictDialog(false)}
        onResolved={handleConflictResolved}
      />

      {/* Update notification banner */}
      {updateAvailable && (
        <div className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:w-96 bg-slate-800 border border-rose-800 rounded-xl shadow-2xl p-4 z-[9999] animate-slide-up">
          <div className="flex items-start gap-3">
            <div className="flex-shrink-0 w-10 h-10 bg-rose-900/50 rounded-full flex items-center justify-center">
              <svg className="w-5 h-5 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-white">Update Available</p>
              <p className="text-xs text-slate-400 mt-0.5">
                A new version of Modern Mesh is ready.
              </p>
            </div>
          </div>
          <div className="flex gap-2 mt-3">
            <button
              onClick={() => setUpdateAvailable(false)}
              className="flex-1 px-3 py-2 text-sm text-slate-400 hover:text-white transition-colors"
            >
              Later
            </button>
            <button
              onClick={handleRefresh}
              className="flex-1 px-3 py-2 bg-rose-900 text-white text-sm font-medium rounded-lg hover:bg-rose-950 transition-colors flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh Now
            </button>
          </div>
        </div>
      )}
    </>
  );
}
