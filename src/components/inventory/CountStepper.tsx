"use client";

import React, { useEffect, useRef, useState } from "react";

/**
 * The one count stepper for every inventory surface (threads, kits, canvases,
 * market tote, Andover, supplies, bobbins).
 *
 * Before this existed the same control was re-implemented ~21 times across four
 * pages and drifted into several different commit paths — some committed on
 * every keystroke, some committed on BOTH Enter and the blur it triggered
 * (applying the delta twice), and most turned a cleared box into `Number("")`
 * = 0, silently zeroing real stock. Every behaviour below is deliberate:
 *
 *  - Commit happens on BLUR only. Enter just blurs, so there is exactly one
 *    commit path and Enter can never double-apply.
 *  - A cleared/!isFinite box is DISCARDED (reverts to the real value), never
 *    committed as 0. Zeroing stock has to be typed deliberately as "0".
 *  - Values are floored and clamped to [min, max] before committing, and we
 *    only call onCommit when the value actually changed.
 *  - The wheel is ignored: scrolling the page with the pointer over a focused
 *    number input used to silently edit stock.
 *  - `busy` disables both buttons so a double-tap can't fire two mutations.
 *  - Pressing +/- shows the new number IMMEDIATELY (the "echo"), without
 *    waiting for the server. 30 of the 33 call sites already updated their own
 *    state optimistically; three did not, so the same button felt instant on
 *    one page and took a second or two on another. Doing it here means no
 *    caller can get it wrong, and a caller that is already optimistic is
 *    unaffected — it just agrees with the echo.
 *
 * Draft state is per-instance rather than keyed by row id, which is safe only
 * because every list that renders this uses a stable React key (design id, DMC
 * number, or dmc+length+size) and freezes sort order while editing. If a list
 * ever re-keys rows mid-edit, the open draft would follow the position instead
 * of the row.
 */

export type StepperTone = "neutral" | "home" | "market" | "andover" | "supply";
export type StepperSize = "sm" | "md";

// `text` is kept separate from `input` so a caller-supplied valueClassName
// (e.g. red when out of stock) can replace it outright — two conflicting
// Tailwind text-colour utilities on one element resolve by CSS order, not by
// the order they appear in the class string, so they must never both be set.
const TONE: Record<StepperTone, { input: string; text: string; ring: string; label: string }> = {
  // Home is deliberately neutral so it can't be confused with Market (emerald)
  // or Andover (sky) — those two colours mean "location" everywhere in the app.
  neutral: { input: "bg-slate-700 border-slate-600", text: "text-white", ring: "focus:ring-slate-400", label: "text-slate-500" },
  home: { input: "bg-slate-700 border-slate-600", text: "text-white", ring: "focus:ring-slate-400", label: "text-slate-500" },
  market: { input: "bg-slate-700 border-emerald-700/60", text: "text-emerald-200", ring: "focus:ring-emerald-700", label: "text-emerald-500" },
  andover: { input: "bg-slate-700 border-sky-700/60", text: "text-sky-200", ring: "focus:ring-sky-700", label: "text-sky-500" },
  supply: { input: "bg-slate-700 border-purple-700/60", text: "text-purple-200", ring: "focus:ring-purple-700", label: "text-purple-400" },
};

// `sm` is what 27 of the 29 call sites use, because it's the only size that fits
// three or four of these on one table row. At 32×32 it is well under the 44px
// touch floor, and a mis-tap here doesn't just fail — it moves stock to the
// wrong location. So `sm` grows to the floor on touch devices only
// (`pointer-coarse`), where the extra height costs nothing and the extra width
// is 8px per button. Mouse-driven layouts are untouched.
const SIZE: Record<StepperSize, { btn: string; icon: string; input: string; text: string }> = {
  sm: {
    btn: "h-8 w-8 pointer-coarse:h-11 pointer-coarse:w-10",
    icon: "w-4 h-4 pointer-coarse:w-5 pointer-coarse:h-5",
    input: "w-14 h-8 pointer-coarse:h-11",
    text: "text-sm pointer-coarse:text-base",
  },
  md: { btn: "h-11 w-11", icon: "w-5 h-5", input: "w-16 h-11", text: "text-base" },
};

export interface CountStepperProps {
  value: number;
  /** Commit an absolute, already-clamped value. */
  onCommit: (next: number) => void | Promise<unknown>;
  /** If given, the −/+ buttons send a delta instead of an absolute value. */
  onDelta?: (delta: number) => void | Promise<unknown>;
  min?: number;
  max?: number;
  step?: number;
  tone?: StepperTone;
  size?: StepperSize;
  /** Required. Describes the count, e.g. "Home kits for Anchor". */
  ariaLabel: string;
  /** Optional uppercase caption above the control. */
  label?: string;
  /** Tooltip for the caption (e.g. explaining market semantics). */
  labelTitle?: string;
  /**
   * Reports the in-progress draft (null when there is none) for callers that
   * render something derived from the value as you type — e.g. a live "N yards"
   * preview beside the box. Purely for display; the committed value still only
   * arrives via onCommit/onDelta.
   */
  onDraftChange?: (draft: string | null) => void;
  /** Disables both buttons while a mutation is in flight. */
  busy?: boolean;
  disabled?: boolean;
  /**
   * Disable one direction independently of the value — e.g. a Market "+" pulls
   * stock from Home, so it must be disabled when Home is empty even though the
   * market count itself is nowhere near its max.
   */
  disableIncrement?: boolean;
  disableDecrement?: boolean;
  /** Extra classes for the input text (e.g. red when out of stock). */
  valueClassName?: string;
  decrementTitle?: string;
  incrementTitle?: string;
}

export default function CountStepper({
  value,
  onCommit,
  onDelta,
  min = 0,
  max,
  step = 1,
  tone = "neutral",
  size = "sm",
  ariaLabel,
  label,
  labelTitle,
  busy = false,
  disabled = false,
  disableIncrement = false,
  disableDecrement = false,
  valueClassName = "",
  decrementTitle,
  incrementTitle,
  onDraftChange,
}: CountStepperProps) {
  const [draft, setDraftState] = useState<string | null>(null);

  // What we are showing until the server answers, or null when we are showing
  // the real value. Cleared on BOTH edges because neither alone is sufficient:
  //  - the value prop arriving covers the normal case, but a write that fails,
  //    or that the server clamps back to the value we already had, never
  //    changes the prop — the echo would then be stuck showing a number that
  //    never happened, which is far worse than being slow.
  //  - the write settling covers that, but a caller whose handler returns void
  //    settles on the next microtask, before any refetch, so it cannot be the
  //    only clear either.
  const [echo, setEchoState] = useState<number | null>(null);
  const echoSeq = useRef(0);
  const setEcho = (n: number | null) => {
    echoSeq.current += 1;
    setEchoState(n);
  };
  useEffect(() => {
    setEchoState(null);
  }, [value]);
  // Single choke point so every path that clears or updates the draft (commit,
  // wheel, Escape, typing) reports it — a caller's live preview must never be
  // left showing a draft that has already been discarded.
  const setDraft = (next: string | null) => {
    setDraftState(next);
    onDraftChange?.(next);
  };
  const t = TONE[tone];
  const s = SIZE[size];

  const clamp = (n: number) => {
    let v = Math.floor(n);
    if (v < min) v = min;
    if (max !== undefined && v > max) v = max;
    return v;
  };

  // The number on screen: a pending echo if there is one, else the real value.
  // Repeated taps compose from it, so -,-,- reads 5,4,3,2 rather than 5,4,4,4.
  const shown = echo ?? value;

  // Show `next` straight away, then put the real value back once the caller's
  // write resolves. A later tap supersedes an earlier one's cleanup, so a slow
  // first request can't wipe the echo of a faster second.
  const withEcho = (next: number, run: () => void | Promise<unknown>) => {
    setEcho(next);
    const seq = echoSeq.current;
    // Only the most recent tap may clear the echo.
    const clear = () => { if (echoSeq.current === seq) setEchoState(null); };
    // try/catch as well as .then(,) because a handler that throws
    // SYNCHRONOUSLY never produces a promise to reject, and the echo would
    // then stay on screen for good — showing a count that never happened.
    try {
      Promise.resolve(run()).then(clear, clear);
    } catch {
      clear();
    }
  };

  const commitDraft = () => {
    const raw = draft;
    setDraft(null); // always drop the draft; the real value re-renders
    if (raw === null || raw.trim() === "") return; // cleared → discard, never 0
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const next = clamp(parsed);
    if (next !== shown) withEcho(next, () => onCommit(next));
  };

  const bump = (delta: number) => {
    if (busy || disabled) return;
    const next = clamp(shown + delta);
    if (next === shown) return;
    // Let the caller clamp against the authoritative value.
    withEcho(next, () => (onDelta ? onDelta(next - shown) : onCommit(next)));
  };

  const atMin = shown <= min;
  const atMax = max !== undefined && shown >= max;

  const btnBase =
    "flex items-center justify-center flex-shrink-0 text-slate-400 hover:text-white transition-colors rounded hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-400";

  return (
    <div className="flex flex-col items-center gap-1">
      {label && (
        <span className={`text-[10px] uppercase tracking-wider ${t.label}`} title={labelTitle}>
          {label}
        </span>
      )}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => bump(-step)}
          disabled={disabled || busy || atMin || disableDecrement}
          aria-label={`Remove one — ${ariaLabel}`}
          title={decrementTitle ?? "Remove 1"}
          className={`${btnBase} ${s.btn}`}
        >
          <svg className={s.icon} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 12H4" />
          </svg>
        </button>

        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          aria-label={ariaLabel}
          disabled={disabled}
          value={draft ?? shown}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          // Scrolling the page with the pointer over a focused number input
          // would otherwise silently change stock. Discard any open draft first
          // so the scroll can't commit a half-typed value via the blur.
          onWheel={(e) => {
            setDraft(null);
            e.currentTarget.blur();
          }}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur(); // blur is the single commit path
            } else if (e.key === "Escape") {
              setDraft(null);
              e.currentTarget.blur();
            }
          }}
          className={`${s.input} ${s.text} px-1 text-center font-medium border rounded focus:outline-none focus:ring-2 ${t.input} ${t.ring} ${valueClassName || t.text} [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
        />

        <button
          type="button"
          onClick={() => bump(step)}
          disabled={disabled || busy || atMax || disableIncrement}
          aria-label={`Add one — ${ariaLabel}`}
          title={incrementTitle ?? "Add 1"}
          className={`${btnBase} ${s.btn}`}
        >
          <svg className={s.icon} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        </button>
      </div>
    </div>
  );
}
