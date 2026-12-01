"use client";

import React from "react";
import {
  stockElsewhere,
  type ElsewhereLocation,
  type ElsewhereReport,
} from "@/lib/stock-elsewhere";

/**
 * "0 at home" — but is there really none, or are there 70 at Andover?
 *
 * Rendered under any Orders-page row whose home stock cannot cover what it
 * owes: canvases, kit bags and supplies alike, on the three pull-list tabs and
 * on the per-order item rows. One component so all four read the same.
 *
 * The decision of what to say, and how many a button should move, is in
 * `src/lib/stock-elsewhere.ts` (pure, tested). This file is presentation and
 * the click.
 *
 * Colours follow the app-wide convention set in CountStepper: market tote is
 * emerald, Andover is sky. Those two colours mean "location" everywhere.
 */

const CHIP: Record<ElsewhereLocation, string> = {
  market: "bg-emerald-900/40 border-emerald-700/60 text-emerald-200",
  andover: "bg-sky-900/40 border-sky-700/60 text-sky-200",
};

const BUTTON: Record<ElsewhereLocation, string> = {
  market: "border-emerald-600/70 text-emerald-200 hover:bg-emerald-600/20 active:bg-emerald-600/30",
  andover: "border-sky-600/70 text-sky-200 hover:bg-sky-600/20 active:bg-sky-600/30",
};

const PLACE: Record<ElsewhereLocation, string> = {
  market: "market tote",
  andover: "Andover",
};

export interface StockElsewhereProps {
  home: number;
  market: number;
  andover: number;
  /** What this row owes across the orders being packed. */
  needed: number;
  /** Singular noun for the thing, e.g. "canvas", "kit bag", "bag". */
  unit: string;
  unitPlural?: string;
  /**
   * Bring `qty` of them from `from` to home. Omit to show the counts without
   * offering the move — an unmatched product has nothing to move.
   */
  onMove?: (from: ElsewhereLocation, qty: number) => void;
  /** Disables the buttons while a move is in flight. */
  busy?: boolean;
  /**
   * Set for a design in a shared kit pool. The counts shown are the whole
   * pool's, and a move changes the pool — so every member's row moves with it.
   * Saying so is the difference between one transfer and five.
   */
  poolName?: string | null;
  className?: string;
}

export default function StockElsewhere({
  home,
  market,
  andover,
  needed,
  unit,
  unitPlural,
  onMove,
  busy = false,
  poolName = null,
  className = "",
}: StockElsewhereProps) {
  const report = stockElsewhere({ home, market, andover, needed });
  if (!report) return null;

  const plural = unitPlural ?? `${unit}s`;
  const name = (n: number) => (n === 1 ? unit : plural);

  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 ${className}`}>
      <span className="text-xs text-slate-400">
        {home === 0 ? "None at home" : `${home} at home, ${report.short} short`} —
      </span>

      {report.options.length === 0 ? (
        // Deliberately rendered rather than left blank: "we checked and there
        // are none anywhere" must not look the same as a row that was never
        // asked the question.
        <span className="text-xs text-slate-500">
          none in the market tote or at Andover either
        </span>
      ) : (
        report.options.map((opt) => (
          <span key={opt.location} className="inline-flex items-center gap-1">
            <span className={`text-xs px-1.5 py-0.5 rounded border ${CHIP[opt.location]}`}>
              {opt.held} {opt.location === "andover" ? "at Andover" : "in tote"}
            </span>
            {onMove && opt.canMove > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onMove(opt.location, opt.canMove)}
                className={`text-xs px-2 py-0.5 rounded border bg-transparent transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${BUTTON[opt.location]}`}
                title={
                  `Move ${opt.canMove} ${name(opt.canMove)} from ${PLACE[opt.location]} to home. ` +
                  `That is what this row is short, not everything there — it is a pick, not a restock.` +
                  (opt.location === "andover"
                    ? " Andover is another building, so do this when the stock physically comes back with you."
                    : " The tote is stock set aside for craft markets; taking from it leaves that market short.") +
                  (poolName ? ` These bags are the shared ${poolName} pool, so this moves them for every design that uses it.` : "")
                }
              >
                Bring {opt.canMove} →
              </button>
            )}
          </span>
        ))
      )}

      {!report.covered && report.options.length > 0 && (
        <span className="text-xs text-red-400">still {report.stillShort} short</span>
      )}

      {poolName && report.options.length > 0 && (
        <span className="text-xs text-sky-400/80" title={`These are the ${poolName} pool's bags, shared between its designs.`}>
          · shared pool
        </span>
      )}
    </div>
  );
}

/** Re-exported so a caller can decide whether a row needs the line at all. */
export { stockElsewhere };
export type { ElsewhereLocation, ElsewhereReport };
