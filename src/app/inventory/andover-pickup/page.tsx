"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import SectionNav from "@/components/SectionNav";
import { Breadcrumb } from "@/components/Breadcrumb";
import { meshBadgeClassLight } from "@/lib/mesh-badge";
import { useToast } from "@/components/Toast";
import { mutApi } from "@/lib/mut-api";
import { useRefetchOnFocus } from "@/lib/use-refetch-on-focus";

import { TARGET_FOR, defaultSupplyTarget, suggestPickup, isLowOnHand, targetFor, type StockKind } from "@/lib/stock-targets";

interface Design {
  id: string;
  name: string;
  meshCount: number;
  previewImageUrl: string | null;
  isDraft: boolean;
  archivedAt: string | null;
  canvasPrinted: number;
  marketCanvasPrinted: number;
  canvasAndover: number;
  kitsReady: number;
  marketKitsReady: number;
  kitsAndover: number;
  restockTarget: number | null;
  /** The POOL's target on a pooled design — /api/designs resolves it. */
  kitRestockTarget: number | null;
  kitGroupId: string | null;
  kitPool: { name: string; members: number; contents: string | null } | null;
}

interface Supply {
  id: string;
  name: string;
  quantity: number;
  marketQuantity: number;
  andoverQuantity: number;
  restockTarget: number | null;
}

type Section = "canvas" | "kit" | "supply";

interface Row {
  key: string;
  id: string;
  section: Section;
  name: string;
  previewImageUrl: string | null;
  meshCount: number | null;
  onHand: number;
  andover: number;
  suggest: number;
  /** The number that actually applies, default or override. */
  target: number;
  /** This row's own override, if it has one (null = inherits the default). */
  override: number | null;
  /** Set on a shared-kit-pool row: who else draws on these bags. */
  poolNote: string | null;
  /** The KitGroup this row's stock lives on, if any. */
  poolId: string | null;
}

// Canvases top up toward 30, kits toward 10, and a supply toward whatever its
// product type wants (needle minders 30, snip scissors 25, the rest 10) — or
// toward its own number once someone sets one. All three sections behave the
// same way; supplies used to be the odd one out with no target at all, which
// meant they could never say how many to grab.
const suggestQty = (kind: StockKind, andover: number, onHand: number, override?: number | null, name?: string) =>
  suggestPickup(kind, andover, onHand, override, name);

export default function AndoverPickupPage() {
  // A failed pickup used to revert the number with no explanation; the catch
  // below says so instead.
  const { showToast } = useToast();

  const [designs, setDesigns] = useState<Design[]>([]);
  const [supplies, setSupplies] = useState<Supply[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAll, setShowAll] = useState(false);
  // Which of the three lists to show. null = all three, which is the default
  // because a pickup run normally wants everything. The summary cards are the
  // control: they are the three numbers you are already reading, so there is no
  // second row of chips saying the same words.
  const [only, setOnly] = useState<Section | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [qtyOverride, setQtyOverride] = useState<Record<string, string>>({});

  const fetchData = useCallback(async () => {
    try {
      const [dr, sr] = await Promise.all([fetch("/api/designs"), fetch("/api/supplies")]);
      if (dr.ok) {
        const d: Design[] = await dr.json();
        setDesigns(d.filter((x) => !x.isDraft && !x.archivedAt));
      }
      if (sr.ok) setSupplies(await sr.json());
    } catch (e) {
      console.error("Failed to load Andover data:", e);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);
  useRefetchOnFocus(fetchData);

  const allRows: Row[] = useMemo(() => {
    const rows: Row[] = [];
    // Kits are pooled: several designs can share one pile of interchangeable
    // bags, and every member reports the WHOLE pool (see kitStockOf). One row
    // per pool, or three street signs each ask for the pool's entire shortfall
    // and "Mark all picked up" tries to move the same bags three times.
    // Canvases stay per design — only the thread is interchangeable.
    const membersByPool = new Map<string, string[]>();
    for (const d of designs) {
      if (!d.kitGroupId) continue;
      const list = membersByPool.get(d.kitGroupId) ?? [];
      list.push(d.name);
      membersByPool.set(d.kitGroupId, list);
    }
    const pooledRowDone = new Set<string>();

    for (const d of designs) {
      // Separate columns: a design can want 30 canvases and 10 kits at home,
      // and setting one must not move the other.
      const ct = d.restockTarget;
      const kt = d.kitRestockTarget;
      const cOn = d.canvasPrinted + (d.marketCanvasPrinted || 0);
      if ((d.canvasAndover || 0) > 0)
        rows.push({ key: `${d.id}-canvas`, id: d.id, section: "canvas", name: d.name, previewImageUrl: d.previewImageUrl, meshCount: d.meshCount, onHand: cOn, andover: d.canvasAndover, suggest: suggestQty("canvas", d.canvasAndover, cOn, ct), target: targetFor("canvas", ct), override: ct, poolNote: null, poolId: null });
      const kOn = d.kitsReady + (d.marketKitsReady || 0);
      const poolId = d.kitGroupId;
      const alreadyListed = poolId !== null && pooledRowDone.has(poolId);
      if ((d.kitsAndover || 0) > 0 && !alreadyListed) {
        if (poolId) pooledRowDone.add(poolId);
        const members = poolId ? (membersByPool.get(poolId) ?? []) : [];
        rows.push({
          key: poolId ? `pool-${poolId}` : `${d.id}-kit`,
          // Any member will do: adjustKits/moveKits and the kit target all
          // route to the group when the design is pooled.
          id: d.id,
          section: "kit",
          name: poolId && d.kitPool ? d.kitPool.name : d.name,
          // No thumbnail on a pool row — one member's artwork would read as
          // "these are Comm Ave bags" when any of the three can use them.
          previewImageUrl: poolId ? null : d.previewImageUrl,
          meshCount: poolId ? null : d.meshCount,
          onHand: kOn,
          andover: d.kitsAndover,
          suggest: suggestQty("kit", d.kitsAndover, kOn, kt),
          target: targetFor("kit", kt),
          override: kt,
          poolNote: poolId ? `Shared bags · ${members.join(", ")}` : null,
          poolId,
        });
      }
    }
    for (const s of supplies) {
      const on = s.quantity + (s.marketQuantity || 0);
      const st = s.restockTarget;
      if ((s.andoverQuantity || 0) > 0)
        rows.push({ key: `${s.id}-supply`, id: s.id, section: "supply", name: s.name, previewImageUrl: null, meshCount: null, onHand: on, andover: s.andoverQuantity, suggest: suggestQty("supply", s.andoverQuantity, on, st, s.name), target: targetFor("supply", st, s.name), override: st, poolNote: null, poolId: null });
    }
    return rows;
  }, [designs, supplies]);

  const sectionRows = useCallback(
    (section: Section) =>
      allRows
        .filter((r) => r.section === section)
        // Every section is a to-do list now: a row drops off once on-hand is at
        // its target. "Show everything at Andover" brings the rest back.
        .filter((r) => showAll || r.suggest > 0)
        .sort((a, b) => b.suggest - a.suggest || a.onHand - b.onHand),
    [allRows, showAll],
  );

  const canvasRows = useMemo(() => sectionRows("canvas"), [sectionRows]);
  const kitRows = useMemo(() => sectionRows("kit"), [sectionRows]);
  const supplyRows = useMemo(() => sectionRows("supply"), [sectionRows]);

  const qtyFor = (r: Row) => {
    const raw = qtyOverride[r.key];
    if (raw === undefined) return r.suggest;
    if (raw === "") return 0; // cleared box means 0, not "use the suggestion"
    return Math.max(0, Math.min(r.andover, parseInt(raw, 10) || 0));
  };

  const pickup = async (r: Row, qty: number) => {
    if (qty <= 0) return;
    setMoving(r.key);
    // Optimistic move Andover -> home
    if (r.section === "supply") {
      setSupplies((prev) => prev.map((s) => (s.id === r.id ? { ...s, andoverQuantity: s.andoverQuantity - qty, quantity: s.quantity + qty } : s)));
    } else {
      setDesigns((prev) =>
        prev.map((d) => {
          // A pooled kit row's counts are the POOL's, mirrored onto every
          // member. Move them all, or the next render hands the pool's row to
          // a member still holding the old numbers.
          const hit = r.poolId ? d.kitGroupId === r.poolId : d.id === r.id;
          if (!hit) return d;
          return r.section === "canvas"
            ? { ...d, canvasAndover: d.canvasAndover - qty, canvasPrinted: d.canvasPrinted + qty }
            : { ...d, kitsAndover: d.kitsAndover - qty, kitsReady: d.kitsReady + qty };
        }),
      );
    }
    setQtyOverride((p) => {
      const n = { ...p };
      delete n[r.key];
      return n;
    });
    try {
      const res =
        r.section === "supply"
          ? await mutApi(`/api/supplies/${r.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ andoverTransferDelta: qty }),
            })
          : await mutApi(`/api/designs/${r.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ canvasMove: { kind: r.section, from: "andover", to: "home", qty } }),
            });
      if (!res.ok) await fetchData();
    } catch {
      showToast(`Couldn't pick up ${r.name} — nothing was moved`, "error");
      await fetchData();
    }
    setMoving(null);
  };

  const pickupAll = async (rows: Row[], label: string) => {
    // Moving stock is irreversible from here (you'd have to move it back by
    // hand), so a bulk move gets a confirm — every other irreversible action in
    // the app does. Snapshot the quantities first so a mid-loop refetch can't
    // change what we're applying.
    const work = rows.map((r) => ({ r, q: qtyFor(r) })).filter((x) => x.q > 0);
    if (work.length === 0) return;
    const total = work.reduce((s, x) => s + x.q, 0);
    if (!confirm(`Move ${total} ${label.toLowerCase()} from Andover to Home, across ${work.length} item${work.length === 1 ? "" : "s"}?`)) return;
    for (const { r, q } of work) await pickup(r, q);
  };

  // Which column the "want N" number lives in. Three different fields, because
  // a design's canvas and kit targets are independent and a supply is a
  // different table altogether — but one editor, so they can't drift.
  const saveTarget = async (r: Row, next: number | null) => {
    const url: string = r.section === "supply" ? `/api/supplies/${r.id}` : `/api/designs/${r.id}`;
    const body: Record<string, number | null> =
      r.section === "kit" ? { kitRestockTarget: next } : { restockTarget: next };
    try {
      const res = await mutApi(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      showToast(`Couldn't save the target for ${r.name}`, "error");
    }
    await fetchData();
  };

  const totalFor = (rows: Row[]) => rows.reduce((s, r) => s + qtyFor(r), 0);

  const renderSection = (label: string, rows: Row[], accentBtn: string) => (
    <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden">
      <div className="p-4 border-b border-slate-700 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold text-white">{label}</h2>
          <span className="text-xs text-slate-400">
            {rows.length} item{rows.length !== 1 ? "s" : ""} · {totalFor(rows)} to grab
          </span>
        </div>
        {rows.some((r) => qtyFor(r) > 0) && (
          <button onClick={() => pickupAll(rows, label)} disabled={moving !== null} className={`min-h-10 md:min-h-0 text-xs font-medium px-3 py-1.5 rounded-lg ${accentBtn} disabled:opacity-50`}>
            Mark all picked up
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <div className="p-8 text-center text-slate-500 text-sm">
          {showAll ? `Nothing in Andover for ${label.toLowerCase()}.` : `Nothing to pick up — on-hand ${label.toLowerCase()} are all topped up.`}
        </div>
      ) : (
        <div className="divide-y divide-slate-700/50">
          {rows.map((r) => {
            const qty = qtyFor(r);
            const isMoving = moving === r.key;
            // Same target the row shows, name included — without it a needle
            // minder judged itself against the generic 10 while displaying 30.
            const urgent = isLowOnHand(r.section, r.onHand, r.override, r.name);
            return (
              <div key={r.key} className="p-3 flex items-center gap-3">
                {r.previewImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.previewImageUrl} alt="" className="w-11 h-11 rounded object-cover flex-shrink-0" />
                ) : (
                  <div className="w-11 h-11 rounded bg-purple-900/30 border border-purple-700/40 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-purple-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                    </svg>
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {r.section === "supply" || r.poolId ? (
                      <span className="text-white text-sm font-medium truncate">{r.name}</span>
                    ) : (
                      <Link href={`/design/${r.id}/kit`} className="text-white text-sm font-medium truncate hover:text-rose-400">
                        {r.name}
                      </Link>
                    )}
                    {r.meshCount != null && (
                      <span className={`text-[10px] px-1.5 py-0.5 rounded flex-shrink-0 ${meshBadgeClassLight(r.meshCount)}`}>{r.meshCount}ct</span>
                    )}
                  </div>
                  {r.poolNote && <p className="text-[11px] text-emerald-400/80 truncate">{r.poolNote}</p>}
                  <p className="text-xs text-slate-400 flex items-center gap-1.5 flex-wrap">
                    <span className={urgent ? "text-red-400 font-medium" : ""}>{r.onHand} on hand</span>
                    <TargetEditor
                      value={r.override}
                      effective={r.target}
                      onSave={(next) => saveTarget(r, next)}
                    />
                    {" · "}
                    <span className="text-sky-400">{r.andover} at Andover</span>
                  </p>
                </div>
                <div className="text-center">
                  <input
                    type="number"
                    min={0}
                    max={r.andover}
                    value={qtyOverride[r.key] ?? r.suggest}
                    onChange={(e) => setQtyOverride((p) => ({ ...p, [r.key]: e.target.value }))}
                    onFocus={(e) => e.target.select()}
                    className="w-14 px-1 py-1 bg-slate-900 border border-slate-600 rounded text-center text-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <p className="text-[10px] text-slate-500">grab</p>
                </div>
                <button onClick={() => pickup(r, qty)} disabled={isMoving || qty <= 0} className="min-h-10 md:min-h-0 px-3 py-2 rounded-lg text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 flex-shrink-0">
                  {isMoving ? "…" : "Picked up"}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  // Each card both reports a total and selects that list; clicking the active
  // one again goes back to all three. The totals are deliberately NOT filtered
  // — the card you are not looking at is how you decide to look at it.
  const card = (title: string, section: Section, rows: Row[], activeClass: string) => {
    const active = only === section;
    return (
      <button
        type="button"
        onClick={() => setOnly(active ? null : section)}
        aria-pressed={active}
        title={active ? `Showing ${title.toLowerCase()} only — click again to show all three` : `Show only ${title.toLowerCase()}`}
        className={`min-h-10 md:min-h-0 text-left rounded-xl border p-4 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-600 ${
          active ? activeClass : "bg-slate-800 border-slate-700 hover:border-slate-500"
        }`}
      >
        <p className="text-xs uppercase tracking-wider text-slate-400 flex items-center gap-1">
          {title}
          {active && <span className="text-[10px] normal-case tracking-normal text-slate-300">· only</span>}
        </p>
        <p className="text-2xl font-bold text-white">
          {totalFor(rows)}
          <span className="text-sm text-slate-500 font-normal"> across {rows.length}</span>
        </p>
      </button>
    );
  };

  return (
    <div className="dark min-h-screen bg-slate-900">
      <header className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur border-b border-slate-800">
        <div className="max-w-4xl mx-auto px-4 py-3">
          <SectionNav />
        </div>
      </header>
      <div className="max-w-4xl mx-auto px-4 py-6 space-y-5">
        <Breadcrumb items={[{ label: "Inventory", href: "/inventory" }, { label: "Andover Pickup" }]} />

        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-white">Andover Pickup</h1>
            <p className="text-sm text-slate-400 mt-1">
              What to grab from Andover to restock your on-hand stock (Home + Market).
              Defaults are {TARGET_FOR.canvas} canvases, {TARGET_FOR.kit} kits, {defaultSupplyTarget("needle minder")} needle
              minders, {defaultSupplyTarget("snip")} snip scissors and {TARGET_FOR.supply} of anything else — tap a
              &ldquo;want&rdquo; number below to set your own for that item.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer select-none">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="accent-emerald-600" />
            Show everything at Andover
          </label>
        </div>

        <div className="grid grid-cols-3 gap-3">
          {card("Canvases", "canvas", canvasRows, "bg-sky-950/50 border-sky-500")}
          {card("Kits", "kit", kitRows, "bg-emerald-950/50 border-emerald-500")}
          {card("Supplies", "supply", supplyRows, "bg-purple-950/50 border-purple-500")}
        </div>
        {only && (
          // Say so in words as well as colour: the two hidden lists are not
          // empty, and nothing else on the page would tell you that.
          <p className="text-xs text-slate-400">
            Showing {only === "canvas" ? "canvases" : only === "kit" ? "kits" : "supplies"} only.{" "}
            <button onClick={() => setOnly(null)} className="text-emerald-400 hover:text-emerald-300 underline underline-offset-2">
              Show all three
            </button>
          </p>
        )}

        {loading ? (
          <div className="p-12 text-center text-slate-500">Loading…</div>
        ) : (
          <>
            {(!only || only === "canvas") && renderSection("Canvases", canvasRows, "bg-sky-600 text-white hover:bg-sky-700")}
            {(!only || only === "kit") && renderSection("Kits", kitRows, "bg-emerald-600 text-white hover:bg-emerald-700")}
            {(!only || only === "supply") && renderSection("Supplies", supplyRows, "bg-purple-600 text-white hover:bg-purple-700")}
            <p className="text-xs text-slate-500">
              &ldquo;Picked up&rdquo; moves stock from Andover into your Home count. Set how much of each supply is at Andover
              on the Inventory → Supplies tab (the sky &ldquo;Andover&rdquo; field).
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The "want N in Boston" number for one row, editable in place.
 *
 * Blank means this row has no override and follows the house default, so
 * clearing the box is a real action (back to default) rather than an error —
 * the API takes null for exactly that. Each row saves to its own column
 * (canvas, kit or supply), so editing a canvas target no longer drags the kit
 * target along with it.
 */
function TargetEditor({
  value, effective, onSave,
}: { value: number | null; effective: number; onSave: (next: number | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const commit = async () => {
    const raw = draft.trim();
    const next = raw === "" ? null : Math.max(0, Math.floor(Number(raw)));
    if (raw !== "" && !Number.isFinite(next as number)) { setEditing(false); return; }
    if (next === value) { setEditing(false); return; }
    setSaving(true);
    try {
      await onSave(next);
    } finally {
      setSaving(false);
      setEditing(false);
    }
  };

  if (editing) {
    return (
      <input
        autoFocus
        type="number"
        min={0}
        inputMode="numeric"
        value={draft}
        placeholder={String(effective)}
        disabled={saving}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setEditing(false);
        }}
        className="w-16 px-1 py-0.5 bg-slate-900 border border-emerald-700 rounded text-xs text-center text-white focus:outline-none"
      />
    );
  }
  return (
    <button
      onClick={() => { setDraft(value === null ? "" : String(value)); setEditing(true); }}
      title={value === null ? `Default target. Click to set a target just for this item.` : `Custom target. Clear the box to go back to the default.`}
      className={`min-h-10 md:min-h-0 px-1.5 py-0.5 rounded border text-[11px] transition-colors ${
        value === null
          ? "border-slate-600 text-slate-400 hover:border-slate-400 hover:text-slate-200"
          : "border-emerald-700 bg-emerald-900/30 text-emerald-300 hover:bg-emerald-900/60"
      }`}
    >
      want {effective}{value === null && <span className="text-slate-500"> (default)</span>}
    </button>
  );
}
