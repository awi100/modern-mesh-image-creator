/**
 * Saves sent after the editor has closed, by design.
 *
 * Leaving the editor sends what was unsaved (useAutoSave), and a save that
 * fails is retried for a while after the editor has gone. Opening the same
 * design again used to load the server's copy from before that save. If the
 * save landed a moment later, the editor was showing an older picture and its
 * first stroke saved that picture over the save. If it was still retrying, a
 * retry later wrote the older picture over every stroke made since.
 *
 * So the editor waits for it (`pendingLeaveSave`), hurrying a retry that is
 * waiting on a timer (`hurryLeaveSave`), and then asks for the design again.
 */

type Timer = ReturnType<typeof setTimeout>;

interface Entry {
  done: Promise<void>;
  resolve: () => void;
  retry: { run: () => void; timer: Timer } | null;
  hurried: boolean;
  finished: boolean;
  prior: Entry | null;
}

const pending = new Map<string, Entry>();

export interface LeaveSave {
  /** It landed, was queued, or was given up: nothing more will be sent. */
  finish(): void;
  /**
   * Retry in `delayMs`, or at once if an editor is waiting for it. Runs once,
   * whichever comes first: when the timer itself ran it and the editor then
   * hurried it, the same save was sent twice. Returns the timer.
   */
  scheduleRetry(run: () => void, delayMs: number): Timer;
  /** An editor is waiting for it: the next failure ends it, no more retries. */
  readonly hurried: boolean;
}

export function beginLeaveSave(designId: string): LeaveSave {
  let resolve!: () => void;
  const own = new Promise<void>((r) => {
    resolve = r;
  });
  // One still under way for the same design is waited for as well. Any entry
  // still listed is: it can have finished itself and still be waiting for an
  // earlier one, which skipping it would forget.
  const prior = pending.get(designId) ?? null;
  const entry: Entry = {
    done: prior ? Promise.all([prior.done, own]).then(() => undefined) : own,
    resolve,
    retry: null,
    hurried: false,
    finished: false,
    prior,
  };
  pending.set(designId, entry);

  return {
    finish() {
      if (entry.finished) return;
      entry.finished = true;
      entry.retry = null;
      if (pending.get(designId) === entry && !entry.prior) pending.delete(designId);
      entry.resolve();
      // A later entry waiting on this one is cleared when it finishes itself.
      void entry.done.then(() => {
        if (pending.get(designId) === entry) pending.delete(designId);
        entry.prior = null;
      });
    },
    scheduleRetry(run, delayMs) {
      let ran = false;
      const once = () => {
        if (ran) return;
        ran = true;
        if (entry.retry?.run === once) entry.retry = null;
        run();
      };
      const timer = setTimeout(once, delayMs);
      if (!entry.finished) {
        entry.retry = { run: once, timer };
        if (entry.hurried) hurry(entry);
      }
      return timer;
    },
    get hurried() {
      return entry.hurried;
    },
  };
}

/** Settles when the saves sent on leaving this design are over; null if none are. */
export function pendingLeaveSave(designId: string): Promise<void> | null {
  return pending.get(designId)?.done ?? null;
}

function hurry(entry: Entry | null) {
  for (let e = entry; e; e = e.prior) {
    if (e.finished) continue;
    e.hurried = true;
    const retry = e.retry;
    if (retry) {
      e.retry = null;
      clearTimeout(retry.timer);
      retry.run();
    }
  }
}

/** Send a retry waiting on a timer now; the next failure ends the save. */
export function hurryLeaveSave(designId: string): void {
  hurry(pending.get(designId) ?? null);
}
