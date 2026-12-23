/**
 * Was this page just brought back with the browser's Back or Forward button?
 *
 * Next's router answers Back/Forward from its cache: the design page comes
 * back with the design as it was when that page was first opened, not as it
 * is now. Edit a design, go Home, press Back, and the editor showed the old
 * grid; its first stroke then auto-saved the old grid, plus that stroke,
 * over the newer work. The editor asks the server again when this says the
 * page came from history.
 *
 * Two signals, because neither is enough alone:
 *
 * - React renders a Back/Forward INSIDE Next's popstate listener and runs
 *   the editor's effects there, so the event being dispatched is
 *   `window.event`. Whether our own listener has run by then depends on
 *   which was registered first, and that varies from one page load to the
 *   next: after a reload the editor's code loaded after Next's listener, so
 *   the editor asked before anything had been recorded and opened the cached
 *   copy. Measured on a production build.
 * - When the effects run after the event instead, `window.event` is gone,
 *   but every listener has run, ours included, so the pop is recorded.
 *
 * The recorded pop names the page it arrived at, so a Back to Home followed
 * by opening a design within the window is an ordinary load, not a restore.
 */

let popped: { path: string; at: number } | null = null;
// The popstate event a caller has already answered, so our listener, if it
// runs after the caller, does not record it a second time.
let answered: Event | null = null;

/** Note a Back/Forward that arrived at `path`. */
export function noteHistoryPop(path: string, at: number = Date.now()) {
  popped = { path, at };
}

if (typeof window !== "undefined") {
  window.addEventListener(
    "popstate",
    (event) => {
      if (event === answered) return;
      noteHistoryPop(window.location.pathname);
    },
    { capture: true }
  );
}

/**
 * True once if this page was brought back by Back/Forward: asked while that
 * popstate is still being dispatched, or within a few seconds of one that
 * arrived at `path`. The caller that acts on it consumes it, so a later
 * ordinary visit is not mistaken for one.
 */
export function takeHistoryRestore(
  path: string = typeof window !== "undefined" ? window.location.pathname : "",
  now: number = Date.now(),
  windowMs = 5000,
  current: Event | undefined = typeof window !== "undefined" ? window.event : undefined
): boolean {
  if (current?.type === "popstate") {
    answered = current;
    popped = null;
    return true;
  }
  const hit = popped !== null && popped.path === path && now - popped.at < windowMs;
  if (hit) popped = null;
  return hit;
}
