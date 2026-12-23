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
 * A capture listener on window, so it runs before the router's own popstate
 * handler and therefore before the restored page mounts.
 *
 * It records WHERE the Back/Forward went, not just that one happened. Any
 * pop used to count for a few seconds, so Back to Home and then opening a
 * design made that editor skip its load and wait for a refresh, with the
 * previous design's canvas and id still in the store: a stroke in that
 * moment landed on the wrong design.
 */

let popped: { path: string; at: number } | null = null;

/** Note a Back/Forward that arrived at `path`. */
export function noteHistoryPop(path: string, at: number = Date.now()) {
  popped = { path, at };
}

if (typeof window !== "undefined") {
  window.addEventListener(
    "popstate",
    () => noteHistoryPop(window.location.pathname),
    { capture: true }
  );
}

/**
 * True once if Back/Forward arrived at `path` within the last few seconds.
 * The caller that acts on it consumes it, so a later ordinary visit is not
 * mistaken for one.
 */
export function takeHistoryRestore(
  path: string = typeof window !== "undefined" ? window.location.pathname : "",
  now: number = Date.now(),
  windowMs = 5000
): boolean {
  const hit = popped !== null && popped.path === path && now - popped.at < windowMs;
  if (hit) popped = null;
  return hit;
}
