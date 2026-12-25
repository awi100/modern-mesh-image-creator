"use client";

import { useEffect } from "react";
import { SAVE_REQUEST_EVENT, needsFirstSave } from "@/lib/first-save";
import { useEditorStore } from "@/lib/store";

// Auto-save needs a design that exists on the server, so a new design was
// saved by nothing until Save was pressed once. Someone who drew for ten
// minutes and pressed Home lost all of it, with no question asked. This asks
// for that first save as soon as there is a stitch to keep; auto-save and the
// save on leaving cover everything after it.

/** Soon, because until it lands the design is only in this tab. */
export const FIRST_SAVE_DELAY_MS = 1_000;
/** After a try that failed. Each failure shows a message, so not often. */
export const FIRST_SAVE_RETRY_MS = 30_000;

export function firstSaveDelay(now: number, lastTry: number | null): number {
  if (lastTry === null) return FIRST_SAVE_DELAY_MS;
  return Math.max(FIRST_SAVE_DELAY_MS, lastTry + FIRST_SAVE_RETRY_MS - now);
}

export function useFirstSave(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastTry: number | null = null;

    const check = () => {
      // Offline there is nothing to try; coming back online checks again.
      if (timer || !navigator.onLine || !needsFirstSave(useEditorStore.getState())) return;
      timer = setTimeout(() => {
        timer = null;
        // Saved by hand, undone back to empty, or gone offline, since.
        if (!navigator.onLine || !needsFirstSave(useEditorStore.getState())) return;
        lastTry = Date.now();
        window.dispatchEvent(new Event(SAVE_REQUEST_EVENT));
        // Nothing else asks again if it fails and nothing more is drawn. If it
        // works, this finds nothing to do.
        check();
      }, firstSaveDelay(Date.now(), lastTry));
    };
    const onOnline = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      lastTry = null;
      check();
    };

    check();
    const unsubscribe = useEditorStore.subscribe(check);
    window.addEventListener("online", onOnline);
    return () => {
      unsubscribe();
      window.removeEventListener("online", onOnline);
      if (timer) clearTimeout(timer);
    };
  }, [enabled]);
}
