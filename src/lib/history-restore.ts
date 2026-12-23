/**
 * Was the page just reached with the browser's Back or Forward button?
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
 */

let poppedAt = 0;

if (typeof window !== "undefined") {
  window.addEventListener(
    "popstate",
    () => {
      poppedAt = Date.now();
    },
    { capture: true }
  );
}

/**
 * True once after a Back/Forward within the last few seconds; the caller
 * that acts on it consumes it, so a later ordinary visit is not mistaken for
 * one.
 */
export function takeHistoryRestore(now: number = Date.now(), windowMs = 5000): boolean {
  const hit = poppedAt > 0 && now - poppedAt < windowMs;
  if (hit) poppedAt = 0;
  return hit;
}
