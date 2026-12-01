"use client";

import React from "react";
import CountStepper from "@/components/inventory/CountStepper";
import { stockElsewhere, type ElsewhereReport } from "@/lib/stock-elsewhere";

/**
 * "0 at home" — but is there really none, or are there 70 at Andover?
 *
 * Rendered under any Orders-page row whose home stock cannot cover what it
 * owes: canvases, kit bags and supplies alike, on the three pull-list tabs and
 * on the per-order item rows. One component so all four read the same. The
 * decision of whether to render at all is in `src/lib/stock-elsewhere.ts`
 * (pure, tested); this file is presentation.
 *
 * This showed a "Bring N →" button per location until 1 Dec 2026. It was not
 * clear enough: a button that silently decides how many to move, and performs
 * a transfer between two real places, reads as an action whose effect you have
 * to already know. It is now the same Market and Andover CountSteppers as
 * every other inventory surface, so the control means ONE thing app-wide and
 * the moves are made deliberately, by hand:
 *
 *   Market  +  takes one from Home into the tote (disabled when Home is empty)
 *   Market  −  removes it from the tote entirely — it does NOT come back Home
 *   Andover +/− adjusts the Andover count directly; pickup is its own flow
 *
 * That asymmetry on Market is long-standing and deliberate (a tote decrease
 * means "sold at the market, gone"), which is exactly why reusing the shared
 * control matters more than inventing a friendlier one here.
 *
 * Colours follow the convention set in CountStepper: market is emerald,
 * Andover is sky, home is neutral. Those two colours mean "location" app-wide.
 */

export interface StockElsewhereProps {
  home: number;
  market: number;
  andover: number;
  /** What this row owes across the orders being packed. */
  needed: number;
  /** Singular noun for the thing, e.g. "canvas", "kit bag", "bag". */
  unit: string;
  unitPlural?: string;
  /** Name of the row, for the stepper's accessible label. */
  label: string;
  /**
   * Market stepper. Positive takes from Home into the tote; negative removes
   * from the tote outright. Omit to show the counts read-only — an unmatched
   * product has nothing to adjust.
   */
  onMarketDelta?: (delta: number) => void;
  /** Andover stepper. A plain adjustment of the Andover count. */
  onAndoverDelta?: (delta: number) => void;
  /** Disables the steppers while a mutation is in flight. */
  busy?: boolean;
  /**
   * Set for a design in a shared kit pool. The counts shown are the whole
   * pool's, and an edit changes the pool — so every member's row moves with
   * it. Saying so is the difference between one change and five.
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
  label,
  onMarketDelta,
  onAndoverDelta,
  busy = false,
  poolName = null,
  className = "",
}: StockElsewhereProps) {
  const report = stockElsewhere({ home, market, andover, needed });
  if (!report) return null;

  const plural = unitPlural ?? `${unit}s`;
  const poolNote = poolName
    ? ` These are the shared ${poolName} pool's bags, so this changes every design that uses it.`
    : "";

  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 ${className}`}>
      <span className="text-xs text-slate-400">
        {home === 0 ? "None at home" : `${home} at home, ${report.short} short`}
      </span>

      <CountStepper
        value={market}
        onCommit={(next) => onMarketDelta?.(next - market)}
        onDelta={(d) => onMarketDelta?.(d)}
        label="Market"
        tone="market"
        busy={busy}
        disabled={!onMarketDelta}
        // A Market "+" pulls from Home, so it is dead when Home is empty —
        // which, on this component, is the usual case.
        disableIncrement={home <= 0}
        ariaLabel={`${plural} in the market tote for ${label}`}
        labelTitle={
          `${plural} in the craft-market tote. POS sales deduct from here. ` +
          `+ moves one from Home into the tote; − removes it from the tote entirely (it does not go back Home).` +
          poolNote
        }
        decrementTitle={`Remove one ${unit} from the market tote (does not return Home)`}
        incrementTitle={`Move one ${unit} from Home into the market tote`}
      />

      <CountStepper
        value={andover}
        onCommit={(next) => onAndoverDelta?.(next - andover)}
        onDelta={(d) => onAndoverDelta?.(d)}
        label="Andover"
        tone="andover"
        busy={busy}
        disabled={!onAndoverDelta}
        ariaLabel={`${plural} at Andover for ${label}`}
        labelTitle={
          `Bulk ${plural} kept at Andover storage — another building, so change this when the stock physically moves.` +
          poolNote
        }
        decrementTitle="Remove 1 from Andover"
        incrementTitle="Add 1 at Andover"
      />

      {report.elsewhere === 0 ? (
        // Deliberately rendered rather than left blank: "we checked and there
        // are none anywhere" must not look the same as a row never asked.
        <span className="text-xs text-slate-500">none in the tote or at Andover either</span>
      ) : (
        !report.covered && (
          <span className="text-xs text-red-400">
            still {report.stillShort} short with both
          </span>
        )
      )}

      {poolName && (
        <span
          className="text-xs text-sky-400/80"
          title={`These are the ${poolName} pool's bags, shared between its designs.`}
        >
          · shared pool
        </span>
      )}
    </div>
  );
}

/** Re-exported so a caller can decide whether a row needs the line at all. */
export { stockElsewhere };
export type { ElsewhereReport };
