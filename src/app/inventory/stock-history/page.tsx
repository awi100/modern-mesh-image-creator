"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import SectionNav from "@/components/SectionNav";
import { Breadcrumb } from "@/components/Breadcrumb";
import { stockDiff, sourceLabel, unloggedGaps, STOCK_KEYS, type Counts } from "@/lib/stock-log";

interface Row {
  id: string;
  createdAt: string;
  entity: "design" | "kit_group" | "supply";
  entityId: string;
  entityName: string | null;
  op: "insert" | "update" | "delete";
  before: Counts | null;
  after: Counts | null;
  source: string | null;
  note: string | null;
}

interface Subject {
  kind: "design" | "supply";
  id: string;
  name: string;
  kitGroup: string | null;
}

const SOURCES: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "manual", label: "By hand" },
  { value: "order", label: "Orders" },
  { value: "event", label: "Events" },
  { value: "receipt", label: "Received" },
  { value: "none", label: "No reason given" },
];

const SOURCE_STYLE: Record<string, string> = {
  manual: "bg-sky-900/50 text-sky-300",
  order: "bg-slate-700 text-slate-300",
  "order-undo": "bg-amber-900/50 text-amber-300",
  event: "bg-violet-900/50 text-violet-300",
  "event-undo": "bg-amber-900/50 text-amber-300",
  receipt: "bg-emerald-900/50 text-emerald-300",
  "receipt-reversal": "bg-amber-900/50 text-amber-300",
  script: "bg-slate-700 text-slate-300",
};

// Every date in this app is a Boston date (see business-day.ts). This page
// renders only after a fetch, in the browser, so there is no server clock to
// disagree with.
const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

function Change({ label, before, after, change }: { label: string; before: number; after: number; change: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded bg-slate-900/60 border border-slate-700 px-2 py-0.5 text-xs whitespace-nowrap">
      <span className="text-slate-400">{label}</span>
      <span className="text-slate-200 tabular-nums">{before} → {after}</span>
      <span className={`tabular-nums font-semibold ${change > 0 ? "text-emerald-400" : "text-red-400"}`}>
        {change > 0 ? `+${change}` : `−${Math.abs(change)}`}
      </span>
    </span>
  );
}

function StockHistory() {
  const router = useRouter();
  const params = useSearchParams();
  const designId = params.get("design");
  const supplyId = params.get("supply");
  const source = params.get("source") ?? "";
  const qParam = params.get("q") ?? "";

  const [search, setSearch] = useState(qParam);
  const [rows, setRows] = useState<Row[]>([]);
  const [subject, setSubject] = useState<Subject | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const setParam = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(changes)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      router.replace(`/inventory/stock-history${next.size ? `?${next}` : ""}`);
    },
    [params, router],
  );

  const load = useCallback(
    async (before: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (designId) qs.set("design", designId);
        if (supplyId) qs.set("supply", supplyId);
        if (source) qs.set("source", source);
        if (qParam) qs.set("q", qParam);
        if (before) qs.set("before", before);
        const res = await fetch(`/api/inventory/stock-history?${qs}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { subject: Subject | null; rows: Row[]; nextBefore: string | null };
        setSubject(data.subject);
        setRows((prev) => (before ? [...prev, ...data.rows] : data.rows));
        setNextBefore(data.nextBefore);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      setLoading(false);
    },
    [designId, supplyId, source, qParam],
  );

  useEffect(() => {
    load(null);
  }, [load]);

  // Debounce typing into the URL, so a search is shareable and Back works.
  useEffect(() => {
    if (search === qParam) return;
    const t = setTimeout(() => setParam({ q: search.trim() || null }), 300);
    return () => clearTimeout(t);
  }, [search, qParam, setParam]);

  const gaps = useMemo(() => unloggedGaps(rows), [rows]);

  // The newest row's `after` is the count as it stands, for a single item.
  const current = useMemo(() => {
    if (!subject) return null;
    const byEntity = new Map<string, Counts>();
    for (const r of rows) {
      const key = `${r.entity}:${r.entityId}`;
      if (!byEntity.has(key) && r.after) byEntity.set(key, r.after);
    }
    const merged: Counts = {};
    for (const c of byEntity.values()) Object.assign(merged, c);
    return STOCK_KEYS.filter((k) => k.key in merged).map((k) => ({ ...k, value: merged[k.key] }));
  }, [rows, subject]);

  const linkFor = (r: Row) =>
    r.entity === "design" ? `/inventory/stock-history?design=${r.entityId}`
    : r.entity === "supply" ? `/inventory/stock-history?supply=${r.entityId}`
    : null;

  return (
    <div className="max-w-5xl mx-auto px-3 md:px-4 py-6">
      <Breadcrumb items={[{ label: "Tools", href: "/tools" }, { label: "Stock History" }]} className="mb-4" />

      <p className="text-sm text-slate-400 mb-4">
        Every change to a canvas, kit or supply count, with the counts before and after and what made it. Recorded by
        the database itself since 19 Dec 2026, so a change made by a script or straight in the database shows up too,
        marked <span className="text-amber-300">No reason given</span>. Sales before that date are in the{" "}
        <Link href="/inventory/deductions" className="text-rose-400 hover:underline">Sales Log</Link>.
      </p>

      {subject && (
        <div className="mb-4 rounded-xl border border-slate-700 bg-slate-800 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-white font-semibold">
              {subject.name}
              {subject.kitGroup && (
                <span className="ml-2 text-xs font-normal text-slate-400">kits shared in {subject.kitGroup}</span>
              )}
            </h2>
            <button
              onClick={() => setParam({ design: null, supply: null })}
              className="text-sm text-slate-400 hover:text-white"
            >
              Show everything
            </button>
          </div>
          {current && current.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {current.map((c) => (
                <span key={c.key} className="text-slate-400">
                  {c.label}: <span className="text-white tabular-nums">{c.value}</span>
                </span>
              ))}
              <span className="text-xs text-slate-500 self-center">as of the latest change below</span>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 mb-4">
        {!subject && (
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search a design or supply…"
            className="flex-1 min-w-[220px] max-w-md px-4 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700"
          />
        )}
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-800 border border-slate-700 p-1">
          {SOURCES.map((s) => (
            <button
              key={s.value}
              onClick={() => setParam({ source: s.value || null })}
              className={`min-h-10 md:min-h-0 px-3 py-1 text-xs font-medium rounded transition-colors ${source === s.value ? "bg-emerald-800 text-white" : "text-slate-300 hover:bg-slate-700"}`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <button onClick={() => load(null)} className="min-h-10 md:min-h-0 px-3 py-2 text-sm bg-slate-700 hover:bg-slate-600 text-white rounded-lg">
          Refresh
        </button>
      </div>

      {error ? (
        <div className="text-red-400 py-12 text-center">Couldn’t load the history ({error}).</div>
      ) : loading && rows.length === 0 ? (
        <div className="text-slate-400 py-12 text-center">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="text-slate-400 py-12 text-center">No stock changes recorded{subject || qParam || source ? " for this filter" : " yet"}.</div>
      ) : (
        <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden">
          <div className="divide-y divide-slate-700/60">
            {rows.map((r) => {
              const changes = stockDiff(r.before, r.after);
              const gap = gaps.get(r.id);
              const href = linkFor(r);
              const name = r.entity === "kit_group" ? `${r.entityName ?? r.entityId} (kit pool)` : (r.entityName ?? r.entityId);
              return (
                <div key={r.id}>
                  {/* A gap sits UNDER the row it precedes in time, i.e. between
                      this row and the older one below it. */}
                  <div className="px-4 py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-slate-500 w-28 flex-shrink-0">{fmt(r.createdAt)}</span>
                      {!subject && (
                        href ? (
                          <Link href={href} className="text-white hover:text-rose-300 hover:underline min-w-0 truncate">{name}</Link>
                        ) : (
                          <span className="text-white min-w-0 truncate">{name}</span>
                        )
                      )}
                      {subject && r.entity === "kit_group" && <span className="text-slate-400 text-xs">{name}</span>}
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0 ${r.source ? SOURCE_STYLE[r.source] ?? "bg-slate-700 text-slate-300" : "bg-amber-900/50 text-amber-300"}`}
                      >
                        {sourceLabel(r.source)}
                      </span>
                      {r.op !== "update" && (
                        <span className="text-[10px] uppercase tracking-wide text-slate-400">{r.op === "insert" ? "created" : "deleted"}</span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 sm:pl-[7.75rem]">
                      {changes.map((c) => <Change key={c.key} label={c.label} before={c.before} after={c.after} change={c.change} />)}
                      {r.note && <span className="text-slate-400 text-xs ml-1">{r.note}</span>}
                    </div>
                  </div>
                  {gap && (
                    <div className="px-4 py-2 bg-amber-950/40 border-t border-amber-900/50 text-xs text-amber-300 flex flex-wrap items-center gap-1.5 sm:pl-[8.75rem]">
                      <span>Changed with no record before this:</span>
                      {gap.map((c) => <Change key={c.key} label={c.label} before={c.before} after={c.after} change={c.change} />)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {nextBefore && (
        <div className="mt-4 text-center">
          <button
            onClick={() => load(nextBefore)}
            disabled={loading}
            className="min-h-10 md:min-h-0 px-4 py-2 text-sm bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white rounded-lg"
          >
            {loading ? "Loading…" : "Load older"}
          </button>
        </div>
      )}
    </div>
  );
}

export default function StockHistoryPage() {
  return (
    <div className="dark min-h-screen bg-slate-900">
      <header className="bg-slate-800 border-b border-slate-700 sticky top-0 z-40 safe-area-top">
        <div className="max-w-5xl mx-auto px-3 md:px-4 pt-2"><SectionNav /></div>
        <div className="max-w-5xl mx-auto px-3 md:px-4 py-3 md:py-4 flex items-center justify-between gap-3">
          <h1 className="text-white font-semibold">Stock History</h1>
          <Link href="/tools" className="text-sm text-slate-400 hover:text-white">← Tools</Link>
        </div>
      </header>
      {/* useSearchParams forces client rendering; without Suspense it fails
          the build (see SectionNav for the same thing). */}
      <Suspense fallback={<div className="text-slate-400 py-12 text-center">Loading…</div>}>
        <StockHistory />
      </Suspense>
    </div>
  );
}
