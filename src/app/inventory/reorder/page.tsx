"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import SectionNav from "@/components/SectionNav";
import { Breadcrumb } from "@/components/Breadcrumb";
import MeshFilterChips, { MeshFilter } from "@/components/MeshFilterChips";
import { meshBadgeClassLight } from "@/lib/mesh-badge";
import { DEFAULT_LEAD_WEEKS, needsReorder, type ReorderKind, type ReorderStatus } from "@/lib/reorder";

interface ReorderRow {
  kind: ReorderKind;
  id: string;
  key: string;
  name: string;
  subtitle: string | null;
  href: string;
  previewImageUrl: string | null;
  meshCount: number | null;
  stock: number;
  here: number;
  market: number;
  andover: number;
  unitsInWindow: number;
  weeklyVelocity: number;
  weeksOfSupply: number | null;
  status: ReorderStatus;
  suggestedQty: number;
  lowConfidence: boolean;
  totalSold: number;
}

interface ReorderSummary {
  total: number;
  reorderNow: number;
  reorderSoon: number;
  ok: number;
  noSales: number;
  totalUnitsToOrder: number;
  leadWeeks: number;
  safetyWeeks: number;
  reorderPointWeeks: number;
  targetMonths: number;
  windowDays: number;
}

type Section = { rows: ReorderRow[]; summary: ReorderSummary };
type Payload = Record<ReorderKind, Section>;

const SAFETY_WEEK_OPTIONS = [2, 6, 10, 14, 20];
const TARGET_MONTH_OPTIONS = [3, 6, 9, 12];

// Lead-time choices per kind, around each supplier's real turnaround. The kit
// supplier takes months, so offering the printer's 4–8 week options there would
// make every kit look fine until it was far too late to order.
const LEAD_OPTIONS: Record<ReorderKind, number[]> = {
  canvas: [4, 5, 6, 8],
  kit: [8, 10, 13, 16],
  supply: [2, 4, 6, 8],
};

const KIND_META: Record<ReorderKind, { label: string; unit: string; blurb: string }> = {
  canvas: {
    label: "Canvases",
    unit: "Canvases to order",
    blurb: "printed canvases, from the printer",
  },
  kit: {
    label: "Kits",
    unit: "Kits to order",
    blurb: "assembled bags of thread, from the kit supplier",
  },
  supply: {
    label: "Supplies",
    unit: "Supplies to order",
    blurb: "needle minders, scissors, bags, loose thread",
  },
};

const STATUS_META: Record<ReorderStatus, { label: string; badge: string; border: string }> = {
  reorder_now: { label: "Reorder now", badge: "bg-red-900/60 text-red-300", border: "border-l-red-500" },
  reorder_soon: { label: "Reorder soon", badge: "bg-amber-900/50 text-amber-300", border: "border-l-amber-500" },
  ok: { label: "OK", badge: "bg-emerald-900/50 text-emerald-300", border: "border-l-emerald-600" },
  no_sales: { label: "No recent sales", badge: "bg-slate-700 text-slate-300", border: "border-l-slate-600" },
};

export default function ReorderPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<ReorderKind>("canvas");
  const [leadWeeks, setLeadWeeks] = useState<Record<ReorderKind, number>>({ ...DEFAULT_LEAD_WEEKS });
  const [safetyWeeks, setSafetyWeeks] = useState(10);
  const [targetMonths, setTargetMonths] = useState(6);
  const [meshFilter, setMeshFilter] = useState<MeshFilter>("all");
  const [showAll, setShowAll] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const mesh = meshFilter !== "all" ? `&meshCount=${meshFilter}` : "";
      const res = await fetch(
        `/api/inventory/reorder?canvasLeadWeeks=${leadWeeks.canvas}&kitLeadWeeks=${leadWeeks.kit}` +
          `&supplyLeadWeeks=${leadWeeks.supply}&safetyWeeks=${safetyWeeks}&targetMonths=${targetMonths}${mesh}`,
      );
      if (res.ok) setData(await res.json());
    } catch (e) {
      console.error("Failed to load reorder analysis:", e);
    }
    setLoading(false);
  }, [leadWeeks, safetyWeeks, targetMonths, meshFilter]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Refresh on return so sales made elsewhere are reflected.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") fetchData(); };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fetchData]);

  const section = data?.[kind] ?? null;
  const rows = useMemo(() => section?.rows ?? [], [section]);
  const summary = section?.summary ?? null;
  const visibleRows = useMemo(
    () => (showAll ? rows : rows.filter((r) => needsReorder(r.status))),
    [rows, showAll],
  );

  const copyList = () => {
    const list = rows.filter((r) => needsReorder(r.status) && r.suggestedQty > 0);
    if (list.length === 0) return;
    navigator.clipboard.writeText(list.map((r) => `${r.name}\t${r.suggestedQty}`).join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const lead = leadWeeks[kind];
  const meta = KIND_META[kind];
  // Supplies have no mesh count, so the chips would silently empty that tab.
  const showMeshChips = kind !== "supply";

  return (
    <div className="dark min-h-screen bg-slate-900">
      <header className="bg-slate-800 border-b border-slate-700 sticky top-0 z-40 safe-area-top">
        <div className="max-w-4xl mx-auto px-3 md:px-4 pt-2"><SectionNav /></div>
        <div className="max-w-4xl mx-auto px-3 md:px-4 py-3 md:py-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-white font-semibold text-lg">Reorder</h1>
          <div className="flex items-center gap-2">
            <button
              onClick={copyList}
              className="min-h-10 md:min-h-0 px-3 py-1.5 text-sm font-medium bg-rose-900 hover:bg-rose-800 text-white rounded-lg disabled:opacity-40"
              disabled={!summary || summary.reorderNow + summary.reorderSoon === 0}
            >
              {copied ? "Copied!" : `Copy ${meta.label.toLowerCase()} list`}
            </button>
            <Link href="/inventory" className="text-sm text-slate-400 hover:text-white">← Inventory</Link>
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-3 md:px-4 py-6">
        <Breadcrumb items={[{ label: "Inventory", href: "/inventory" }, { label: "Reorder" }]} className="mb-4" />

        {/* What we're buying. Three different suppliers with three different
            lead times, so each gets its own list rather than one mixed one. */}
        <div className="inline-flex gap-1 bg-slate-800 p-1 rounded-lg border border-slate-700 mb-4">
          {(Object.keys(KIND_META) as ReorderKind[]).map((k) => {
            const n = data ? data[k].summary.reorderNow + data[k].summary.reorderSoon : 0;
            return (
              <button
                key={k}
                onClick={() => setKind(k)}
                className={`min-h-10 md:min-h-0 px-3 py-1.5 rounded-md text-sm font-medium transition-colors flex items-center gap-1.5 ${
                  kind === k ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "text-slate-300 hover:bg-slate-700"
                }`}
              >
                {KIND_META[k].label}
                {n > 0 && (
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                    kind === k ? "bg-rose-700 text-white" : "bg-slate-700 text-slate-300"
                  }`}>
                    {n}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <p className="text-sm text-slate-400 mb-4">
          Based on how fast each one is <span className="text-white">actually selling</span> (last {summary?.windowDays ?? 90} days),
          not just how many are left. {meta.label} are {meta.blurb}. One is flagged when the stock we own would run out
          within the lead time plus your buffer — currently <span className="text-white">{lead + safetyWeeks} weeks</span> of
          supply ({lead}w lead + {safetyWeeks}w buffer). The suggested <span className="text-white">order quantity</span> is
          sized to leave about <span className="text-white">{targetMonths} months</span> of stock once the order arrives.
        </p>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 mb-5">
          <div className="flex items-center gap-2">
            <span className="text-xs uppercase tracking-wider text-slate-400" title={`Lead time for ${meta.label.toLowerCase()}`}>
              Lead time
            </span>
            <div className="inline-flex gap-1 bg-slate-800 p-1 rounded-lg border border-slate-700">
              {LEAD_OPTIONS[kind].map((w) => (
                <button
                  key={w}
                  onClick={() => setLeadWeeks((p) => ({ ...p, [kind]: w }))}
                  className={`min-h-10 md:min-h-0 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                    lead === w ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {w}w
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs uppercase tracking-wider text-slate-400" title="Weeks of cover you want left on top of the lead time">Buffer</span>
            <div className="inline-flex gap-1 bg-slate-800 p-1 rounded-lg border border-slate-700">
              {SAFETY_WEEK_OPTIONS.map((w) => (
                <button
                  key={w}
                  onClick={() => setSafetyWeeks(w)}
                  title={`Flag anything under ${lead + w} weeks of supply`}
                  className={`min-h-10 md:min-h-0 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                    safetyWeeks === w ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  +{w}w
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs uppercase tracking-wider text-slate-400">Reorder every</span>
            <div className="inline-flex gap-1 bg-slate-800 p-1 rounded-lg border border-slate-700">
              {TARGET_MONTH_OPTIONS.map((m) => (
                <button
                  key={m}
                  onClick={() => setTargetMonths(m)}
                  title={`Order enough to last ~${m} months`}
                  className={`min-h-10 md:min-h-0 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                    targetMonths === m ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {m}mo
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="accent-rose-700" />
            Show all {meta.label.toLowerCase()}
          </label>
        </div>

        {/* Summary */}
        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-5">
            <div className="bg-red-900/30 rounded-lg p-3 border border-red-800/50">
              <p className="text-xs text-red-400 uppercase tracking-wider">Reorder now</p>
              <p className="text-2xl font-bold text-red-300">{summary.reorderNow}</p>
            </div>
            <div className="bg-amber-900/30 rounded-lg p-3 border border-amber-800/50">
              <p className="text-xs text-amber-400 uppercase tracking-wider">Reorder soon</p>
              <p className="text-2xl font-bold text-amber-300">{summary.reorderSoon}</p>
            </div>
            <div className="bg-emerald-900/20 rounded-lg p-3 border border-emerald-800/40">
              <p className="text-xs text-emerald-400 uppercase tracking-wider">OK</p>
              <p className="text-2xl font-bold text-emerald-300">{summary.ok}</p>
            </div>
            <div className="bg-sky-900/30 rounded-lg p-3 border border-sky-800/50">
              <p className="text-xs text-sky-400 uppercase tracking-wider">{meta.unit}</p>
              <p className="text-2xl font-bold text-sky-200">{summary.totalUnitsToOrder}</p>
              <p className="text-[11px] text-slate-400 mt-0.5">for ~{summary.targetMonths} mo of stock</p>
            </div>
          </div>
        )}

        {showMeshChips && (
          <div className="mb-5">
            <MeshFilterChips value={meshFilter} onChange={setMeshFilter} />
          </div>
        )}

        {loading ? (
          <div className="text-slate-400 py-12 text-center">Loading…</div>
        ) : visibleRows.length === 0 ? (
          <div className="bg-slate-800 rounded-xl border border-emerald-800/50 p-8 text-center">
            <p className="text-emerald-300 font-medium">Nothing needs reordering</p>
            <p className="text-slate-400 text-sm mt-1">
              No {meta.label.toLowerCase().replace(/e?s$/, "")} is on track to run out within {lead + safetyWeeks} weeks.
              Turn on &ldquo;Show all {meta.label.toLowerCase()}&rdquo; to see everything.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {visibleRows.map((r) => {
              const sm = STATUS_META[r.status];
              return (
                <div
                  key={r.key}
                  className={`bg-slate-800 rounded-xl border border-slate-700 border-l-4 ${sm.border} p-3 md:p-4 flex flex-wrap items-center gap-3`}
                >
                  <Link href={r.href} className="flex-shrink-0">
                    {r.previewImageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={r.previewImageUrl} alt="" className="w-12 h-12 rounded-lg object-cover border border-slate-600" />
                    ) : (
                      <div className="w-12 h-12 rounded-lg bg-slate-700 border border-slate-600" />
                    )}
                  </Link>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Link href={r.href} className="text-white font-medium truncate hover:text-rose-400">{r.name}</Link>
                      {r.meshCount != null && (
                        <span className={`text-xs px-1.5 py-0.5 rounded flex-shrink-0 ${meshBadgeClassLight(r.meshCount)}`}>{r.meshCount}ct</span>
                      )}
                    </div>
                    {r.subtitle && <p className="text-[11px] text-emerald-400/80 truncate">{r.subtitle}</p>}
                    <p className="text-xs text-slate-400 mt-0.5">
                      <span className="text-white font-semibold">{r.weeklyVelocity}</span>/wk
                      {" · "}
                      <span className="text-white font-semibold">{r.stock}</span> owned
                      {r.andover > 0 && (
                        <span className="text-slate-500"> ({r.here + r.market} on hand · {r.andover} Andover)</span>
                      )}
                      {r.weeksOfSupply !== null ? (
                        <>
                          {" · ~"}
                          <span className={r.status === "reorder_now" ? "text-red-300 font-semibold" : "text-slate-200"}>{r.weeksOfSupply}</span> wks left
                        </>
                      ) : (
                        <> · no recent sales</>
                      )}
                      {r.lowConfidence && r.status !== "no_sales" && (
                        <span className="text-slate-500"> · low data</span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 flex-shrink-0">
                    <span className={`text-xs font-bold uppercase tracking-wide px-2 py-1 rounded ${sm.badge}`}>
                      {sm.label}
                    </span>
                    {r.suggestedQty > 0 && (
                      <div className="text-right leading-none w-14">
                        <span className="text-[10px] uppercase tracking-wider text-slate-400">{needsReorder(r.status) ? "order" : "top up"}</span>
                        <div className={`text-xl font-bold ${needsReorder(r.status) ? "text-white" : "text-slate-400"}`}>{r.suggestedQty}</div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
