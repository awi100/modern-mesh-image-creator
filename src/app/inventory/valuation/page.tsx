"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import SectionNav from "@/components/SectionNav";
import { Breadcrumb } from "@/components/Breadcrumb";
import { useToast } from "@/components/Toast";
import { businessDayOf, businessToday } from "@/lib/business-day";

type Kind = "canvas" | "kit" | "thread" | "supply";

interface Row {
  key: string;
  kind: Kind;
  label: string;
  detail: string | null;
  designId: string | null;
  kitGroupId: string | null;
  supplyId: string | null;
  threadKey: string | null;
  home: number;
  market: number;
  andover: number;
  onHand: number;
  covered: number;
  uncovered: number;
  value: number;
  valueNewestFirst: number;
  avgUnitCost: number | null;
  estimated: boolean;
  defaultUnitCost: number | null;
  note: string | null;
}

interface CategoryTotal {
  kind: Kind;
  units: number;
  value: number;
  valueNewestFirst: number;
  uncoveredItems: number;
  uncoveredUnits: number;
}

interface Report {
  asOf: string;
  rows: Row[];
  byCategory: CategoryTotal[];
  total: number;
  totalNewestFirst: number;
  uncoveredItems: number;
  uncoveredUnits: number;
  exclusions: string[];
  warnings: string[];
}

interface Snapshot {
  id: string;
  asOf: string;
  label: string | null;
  note: string | null;
  totalValue: number;
  canvasValue: number;
  kitValue: number;
  threadValue: number;
  supplyValue: number;
  uncoveredUnits: number;
  createdAt: string;
  _count?: { lines: number };
}

const KIND_LABEL: Record<Kind, string> = {
  canvas: "Canvases",
  kit: "Kits (bags of thread)",
  thread: "Kit thread (skeins)",
  supply: "Supplies & retail thread",
};

const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

/** Always en-US. A bare toLocaleString() takes the runtime's locale, which is
 *  not the same on the server as in the browser — the same hydration trap. */
const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, noun: string) => `${count(n)} ${noun}${n === 1 ? "" : "s"}`;

export default function ValuationPage() {
  const { showToast } = useToast();
  /**
   * Empty until the BROWSER says what day it is.
   *
   * This page is statically prerendered (`○ /inventory/valuation` in the build
   * output), so anything rendered from a clock is the clock of the BUILD, not
   * of the visit. Seeding this with today's date stamped the build date into
   * the HTML — `value="2026-12-13"` and "Save count as of 2026-12-13" were
   * literally in `.next/server/app/inventory/valuation.html` — and every
   * visitor from the next day on got that frozen date while their browser
   * rendered the real one. React reports the difference as hydration error
   * #418, which reads as a rendering bug rather than as the stale date it is.
   *
   * Making the cutoff timezone-aware did not fix this and could not: the two
   * sides now agree about the ZONE but the server's answer is still a snapshot
   * taken whenever the last deploy happened. The only fix is to render no date
   * at all until there is a browser to ask, which also means the page finally
   * opens on today instead of on the build date — the difference between the
   * year-end count being right and being quietly a few days stale.
   */
  const [asOf, setAsOf] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<Kind | "all">("all");
  const [uncoveredOnly, setUncoveredOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [rates, setRates] = useState<Record<string, string>>({});

  // After mount, never during render: see the note on `asOf` above.
  useEffect(() => {
    setAsOf((current) => current || businessToday());
  }, []);

  const load = useCallback(async () => {
    // Nothing to ask for until the browser has told us the date.
    if (!asOf) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/valuation?asOf=${asOf}`);
      // Read as text first: a function that runs out of time returns the
      // platform's HTML error page, and res.json() on that reports a syntax
      // error instead of the real problem. (Same lesson as the events sync.)
      const body = await res.text();
      if (!res.ok) {
        let msg = body.slice(0, 200);
        try {
          msg = JSON.parse(body).error ?? msg;
        } catch {
          msg = "The valuation did not finish — it may have run out of time.";
        }
        throw new Error(msg);
      }
      setReport(JSON.parse(body));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [asOf]);

  const loadSnapshots = useCallback(async () => {
    try {
      const res = await fetch("/api/inventory/valuation/snapshot");
      if (res.ok) setSnapshots((await res.json()).snapshots ?? []);
    } catch {
      /* the saved-counts list is not worth an error banner */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    loadSnapshots();
  }, [loadSnapshots]);

  const rows = useMemo(() => {
    if (!report) return [];
    return report.rows.filter(
      (r) => (kindFilter === "all" || r.kind === kindFilter) && (!uncoveredOnly || r.uncovered > 0),
    );
  }, [report, kindFilter, uncoveredOnly]);

  const applyOpening = async (
    payload: { items?: unknown[]; applyDefaultsTo?: Kind | "all" },
    what: string,
  ) => {
    setBusy(true);
    try {
      const res = await fetch("/api/inventory/valuation/opening", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, asOf }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed");
      if (!data.written?.length) {
        const why = data.skipped?.[0]?.reason;
        showToast(why ? `Nothing written — ${why}` : "Nothing to write", "warning");
      } else {
        showToast(
          `${what}: ${plural(data.written.length, "item")}, ${plural(data.totalUnits, "unit")}, ${money(data.totalValue)}`,
          "success",
        );
      }
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const applyRow = (r: Row) => {
    const typed = rates[r.key];
    const unitCost = typed != null && typed !== "" ? Number(typed) : r.defaultUnitCost;
    if (unitCost == null || !Number.isFinite(unitCost)) {
      showToast("Enter a cost per unit for this row", "warning");
      return;
    }
    applyOpening(
      {
        items: [
          {
            kind: r.kind,
            designId: r.designId,
            kitGroupId: r.kitGroupId,
            supplyId: r.supplyId,
            threadKey: r.threadKey,
            unitCost,
          },
        ],
      },
      r.label,
    );
  };

  const saveSnapshot = async () => {
    const label = window.prompt(
      `Save the count as of ${asOf}?\n\nOptional label (e.g. "Year end 2026"):`,
      asOf.endsWith("-12-31") ? `Year end ${asOf.slice(0, 4)}` : "",
    );
    if (label === null) return;
    setBusy(true);
    try {
      const res = await fetch("/api/inventory/valuation/snapshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asOf, label }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed");
      showToast(`Saved ${money(data.snapshot.totalValue)} across ${data.lines} lines`, "success");
      await loadSnapshots();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const uncoveredCount = report?.uncoveredItems ?? 0;

  return (
    <div className="dark min-h-screen bg-slate-900">
      <header className="bg-slate-800 border-b border-slate-700 sticky top-0 z-40 safe-area-top">
        <div className="max-w-6xl mx-auto px-3 md:px-4 pt-2">
          <SectionNav />
        </div>
        <div className="max-w-6xl mx-auto px-3 md:px-4 py-3 md:py-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-white font-semibold text-lg">Inventory at cost</h1>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm text-slate-400">
              As of{" "}
              <input
                type="date"
                value={asOf}
                onChange={(e) => setAsOf(e.target.value)}
                className="ml-1 bg-slate-900 border border-slate-600 rounded-lg px-2 py-1 text-white text-sm"
              />
            </label>
            <a
              href={asOf ? `/api/inventory/valuation?asOf=${asOf}&format=csv` : undefined}
              aria-disabled={!asOf}
              className={`px-3 py-1.5 text-sm font-medium text-white rounded-lg ${
                asOf
                  ? "border border-slate-600 hover:bg-slate-700"
                  : "border border-slate-600 opacity-40 pointer-events-none"
              }`}
            >
              Export CSV
            </a>
            <button
              onClick={saveSnapshot}
              disabled={busy || !report || !asOf}
              className="min-h-10 md:min-h-0 px-3 py-1.5 text-sm font-medium bg-rose-900 hover:bg-rose-800 disabled:opacity-40 text-white rounded-lg"
            >
              Save count{asOf ? ` as of ${asOf}` : ""}
            </button>
            <Link href="/inventory" className="text-sm text-slate-400 hover:text-white">
              ← Inventory
            </Link>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-3 md:px-4 py-6">
        <Breadcrumb
          items={[{ label: "Inventory", href: "/inventory" }, { label: "At cost" }]}
          className="mb-4"
        />

        <p className="text-sm text-slate-400 mb-5">
          Quantity x cost, for everything on the shelf — the ending-inventory figure a tax return
          asks for. Prices come from supplier invoices (cost layers), valued FIFO.{" "}
          <span className="text-amber-300">
            The date filters the invoices, not the counts: a stock column keeps no history, so run
            this on the day and press Save.
          </span>
        </p>

        {loading && <div className="text-slate-400 py-10 text-center">Valuing…</div>}

        {error && (
          <div className="mb-5 rounded-xl border border-red-800 bg-red-950/50 px-4 py-3 text-sm text-red-200">
            {error}
            <button onClick={load} className="ml-3 underline hover:text-white">
              Retry
            </button>
          </div>
        )}

        {report && !loading && (
          <>
            {/* Totals */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
              {report.byCategory.map((c) => (
                <button
                  key={c.kind}
                  onClick={() => {
                    setKindFilter(kindFilter === c.kind ? "all" : c.kind);
                    setUncoveredOnly(false);
                  }}
                  className={`min-h-10 md:min-h-0 text-left rounded-xl border px-4 py-3 transition-colors ${
                    kindFilter === c.kind
                      ? "border-indigo-500 bg-slate-800"
                      : "border-slate-700 bg-slate-800 hover:border-slate-500"
                  }`}
                >
                  <div className="text-xs text-slate-400">{KIND_LABEL[c.kind]}</div>
                  <div className="text-xl font-semibold text-white">{money(c.value)}</div>
                  <div className="text-xs text-slate-500">
                    {plural(c.units, "unit")}
                    {c.uncoveredUnits > 0 && (
                      <span className="text-amber-400"> · {c.uncoveredUnits} no cost</span>
                    )}
                  </div>
                </button>
              ))}
              <div className="rounded-xl border border-emerald-700 bg-emerald-950/40 px-4 py-3">
                <div className="text-xs text-emerald-300">Grand total</div>
                <div className="text-xl font-semibold text-white">{money(report.total)}</div>
                <div className="text-xs text-emerald-500/80">FIFO, as of {report.asOf}</div>
              </div>
            </div>

            {/* Warnings */}
            {uncoveredCount > 0 && (
              <div className="mb-4 rounded-xl border border-amber-700 bg-amber-950/40 px-4 py-3 text-sm text-amber-100">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    <strong>{plural(uncoveredCount, "item")}</strong> holding{" "}
                    <strong>{plural(report.uncoveredUnits, "unit")}</strong> without a cost,
                    counted as $0. The total is too low until they have one.
                  </span>
                  <button
                    onClick={() => {
                      setUncoveredOnly(true);
                      setKindFilter("all");
                    }}
                    className="min-h-10 md:min-h-0 px-2.5 py-1 rounded-lg bg-amber-800 hover:bg-amber-700 text-white text-xs font-medium"
                  >
                    Show them
                  </button>
                  <button
                    onClick={() => applyOpening({ applyDefaultsTo: "all" }, "Opening costs applied")}
                    disabled={busy}
                    className="min-h-10 md:min-h-0 px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-40 text-white text-xs font-medium"
                  >
                    Apply default rates to all
                  </button>
                </div>
              </div>
            )}

            {report.warnings.length > 0 && (
              <details className="mb-4 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3">
                <summary className="text-sm text-slate-300 cursor-pointer">
                  {plural(report.warnings.length, "thing")} worth reading before you file this
                </summary>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-400 list-disc pl-5">
                  {report.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </details>
            )}

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
              <button
                onClick={() => {
                  setKindFilter("all");
                  setUncoveredOnly(false);
                }}
                className={`px-3 py-1 rounded-full border ${
                  kindFilter === "all" && !uncoveredOnly
                    ? "border-indigo-500 text-white"
                    : "border-slate-600 text-slate-400 hover:text-white"
                }`}
              >
                All {report.rows.length}
              </button>
              <button
                onClick={() => setUncoveredOnly((v) => !v)}
                className={`px-3 py-1 rounded-full border ${
                  uncoveredOnly
                    ? "border-amber-500 text-amber-200"
                    : "border-slate-600 text-slate-400 hover:text-white"
                }`}
              >
                No cost {uncoveredCount}
              </button>
              <span className="text-slate-500 text-xs ml-auto">
                Showing {plural(rows.length, "row")}
              </span>
            </div>

            {/* Rows */}
            <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-400 border-b border-slate-700">
                  <tr>
                    <th className="text-left px-3 py-2">Item</th>
                    <th className="text-right px-2 py-2">Home</th>
                    <th className="text-right px-2 py-2">Tote</th>
                    <th className="text-right px-2 py-2">Andover</th>
                    <th className="text-right px-2 py-2">On hand</th>
                    <th className="text-right px-2 py-2">Avg cost</th>
                    <th className="text-right px-2 py-2">Value</th>
                    <th className="text-left px-3 py-2">No cost</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="border-b border-slate-700/60 last:border-0">
                      <td className="px-3 py-2">
                        <div className="text-white">
                          {r.label}
                          {r.estimated && (
                            <span className="ml-2 text-[10px] uppercase tracking-wide text-amber-400">
                              est
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {KIND_LABEL[r.kind]}
                          {r.detail ? ` · ${r.detail}` : ""}
                        </div>
                        {r.note && <div className="text-xs text-slate-600 italic">{r.note}</div>}
                      </td>
                      <td className="text-right px-2 py-2 text-slate-300">{r.home || ""}</td>
                      <td className="text-right px-2 py-2 text-slate-300">{r.market || ""}</td>
                      <td className="text-right px-2 py-2 text-slate-300">{r.andover || ""}</td>
                      <td className="text-right px-2 py-2 text-white font-medium">{r.onHand}</td>
                      <td className="text-right px-2 py-2 text-slate-400">
                        {r.avgUnitCost == null ? "—" : `$${r.avgUnitCost.toFixed(2)}`}
                      </td>
                      <td className="text-right px-2 py-2 text-white">
                        {money(r.value)}
                      </td>
                      <td className="px-3 py-2">
                        {r.uncovered > 0 ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-amber-400 text-xs whitespace-nowrap">
                              {plural(r.uncovered, "unit")}
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder={
                                r.defaultUnitCost == null ? "$/unit" : r.defaultUnitCost.toFixed(2)
                              }
                              value={rates[r.key] ?? ""}
                              onChange={(e) =>
                                setRates((p) => ({ ...p, [r.key]: e.target.value }))
                              }
                              className="w-20 bg-slate-900 border border-slate-600 rounded px-1.5 py-0.5 text-white text-xs"
                            />
                            <button
                              onClick={() => applyRow(r)}
                              disabled={busy}
                              className="min-h-10 md:min-h-0 px-2 py-0.5 rounded bg-slate-700 hover:bg-slate-600 disabled:opacity-40 text-white text-xs whitespace-nowrap"
                            >
                              Apply
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-600 text-xs">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                        Nothing matches this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Saved counts */}
            <div className="mt-6 bg-slate-800 rounded-xl border border-slate-700 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-700">
                <h2 className="text-white font-medium text-sm">Saved counts</h2>
                <p className="text-xs text-slate-500">
                  Frozen the moment they were taken. January sales move the live numbers above; these
                  do not move.
                </p>
              </div>
              {snapshots.length === 0 ? (
                <div className="px-4 py-5 text-sm text-slate-500">
                  None saved yet. Press “Save count as of {asOf}”.
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-slate-400 border-b border-slate-700">
                    <tr>
                      <th className="text-left px-4 py-2">As of</th>
                      <th className="text-left px-2 py-2">Label</th>
                      <th className="text-right px-2 py-2">Canvases</th>
                      <th className="text-right px-2 py-2">Kits</th>
                      <th className="text-right px-2 py-2">Thread</th>
                      <th className="text-right px-2 py-2">Supplies</th>
                      <th className="text-right px-4 py-2">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshots.map((s) => (
                      <tr key={s.id} className="border-b border-slate-700/60 last:border-0">
                        <td className="px-4 py-2 text-white">{businessDayOf(new Date(s.asOf))}</td>
                        <td className="px-2 py-2 text-slate-300">
                          {s.label ?? "—"}
                          {s.uncoveredUnits > 0 && (
                            <span className="ml-2 text-xs text-amber-400">
                              {s.uncoveredUnits} units had no cost
                            </span>
                          )}
                        </td>
                        <td className="text-right px-2 py-2 text-slate-300">
                          {money(s.canvasValue)}
                        </td>
                        <td className="text-right px-2 py-2 text-slate-300">{money(s.kitValue)}</td>
                        <td className="text-right px-2 py-2 text-slate-300">
                          {money(s.threadValue)}
                        </td>
                        <td className="text-right px-2 py-2 text-slate-300">
                          {money(s.supplyValue)}
                        </td>
                        <td className="text-right px-4 py-2 text-white font-medium">
                          {money(s.totalValue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* What is not in the number */}
            <details className="mt-4 text-xs text-slate-500">
              <summary className="cursor-pointer text-slate-400">What this total leaves out</summary>
              <ul className="mt-2 space-y-1 list-disc pl-5">
                {report.exclusions.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </details>
          </>
        )}
      </div>
    </div>
  );
}
