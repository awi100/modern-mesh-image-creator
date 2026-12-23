"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import SectionNav from "@/components/SectionNav";
import { Breadcrumb } from "@/components/Breadcrumb";
import { mutApi } from "@/lib/mut-api";
import DesignPicker from "@/components/events/DesignPicker";
import {
  PART_TITLE,
  STOCK_PARTS,
  allDeducted,
  anyDeducted,
  isDeducted,
  partNoun,
  type PartTimes,
  type StockPart,
} from "@/lib/ticket-tailor/parts";
import {
  ATTENDEE_SORT_LABELS,
  DEFAULT_ATTENDEE_SORT,
  attendeeSortField,
  flipAttendeeSort,
  sortAttendees,
  type AttendeeSort,
} from "@/lib/ticket-tailor/attendee-sort";

interface DesignRef { id: string; name: string; meshCount: number }
interface Attendee {
  ttTicketId: string; attendeeName: string | null; orderNumber: string | null;
  orderStatus: string | null; buyerName: string | null; canvasAnswer: string | null;
  resolveStatus: string; design: DesignRef | null; overrideDesignId: string | null;
  overrideNote: string | null; needsKit: boolean; voidedAt: string | null;
  orderCancelled: boolean; ticketTypeName: string | null; listedPriceCents: number | null;
  excludedAt: string | null; excludedReason: string | null;
  signedUpAt: string | null;
}
interface Stock {
  canvasHome: number; canvasMarket: number; canvasAndover: number;
  kitsHome: number; kitsMarket: number; kitsAndover: number;
  kitPool: { name: string | null; members: number } | null;
}
interface ToBring { designId: string; designName: string | null; tickets: number; canvas: number; kits: number; stock: Stock | null }
interface Discrepancy { kind: string; message: string; count?: number; ttTicketIds?: string[] }
interface Deduction {
  id: string; ttTicketId: string; designName: string | null; part: string; location: string;
  canvasRequested: number; canvasDeducted: number; kitsRequested: number; kitsDeducted: number;
  canvasFromAndover: number; kitsFromAndover: number; skippedForPos: boolean; reversedAt: string | null;
}
interface Detail {
  event: {
    id: string; ttEventId: string; name: string; venueName: string | null; startsAt: string;
    state: string; allowHistoricalConfirm: boolean; confirmedAt: string | null;
    confirmLocation: string | null; lastSyncedAt: string | null; posDay: string;
    /** When each half came off the shelf, or null while it is still on it. */
    canvasConfirmedAt: string | null; kitsConfirmedAt: string | null;
  };
  attendees: Attendee[];
  toBring: ToBring[];
  plan: { totalCanvas: number; totalKits: number; unmapped: number; noAnswer: number; ignored: number; excluded: number; masked: number };
  unmappedAnswers: { answer: string; tickets: number }[];
  posOverlap: { designId: string; designName: string | null; tickets: number; posUnits: number; posKits: number }[];
  discrepancies: Discrepancy[];
  deductions: Deduction[];
  revenueCents: number;
}
interface PartPlan {
  deductedAt: string | null;
  /** Units this half would take, after its own skip list. */
  total: number;
  draws: { designId: string; designName: string | null; want: number;
           fromPrimary: number; fromAndover: number; short: number }[];
  short: { designId: string; designName: string | null; short: number }[];
  skipped: { designId: string; designName: string | null; canvas: number; kits: number }[];
  canConfirm: boolean;
}
interface PlanResp {
  location: string;
  posOverlap: Detail["posOverlap"]; blockers: string[];
  /** One block per half — canvases and kits are deducted separately, each
   *  with its own "already rung up through POS" list. */
  parts: Record<StockPart, PartPlan>;
}

const money = (c: number) => `$${(c / 100).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

/**
 * Signup stamps are minutes apart within one booking rush, so the time shows.
 *
 * Takes the nullable value and does its own parse check, so an unparseable
 * stamp reads "unknown" here exactly as the sorter treats it — rendering
 * "Invalid Date" beside a row the sorter had already pushed to the bottom
 * would be two different answers to the same question.
 */
const signupStamp = (iso: string | null) => {
  if (!iso) return "unknown";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "unknown";
  return new Date(t).toLocaleString(undefined, {
    day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });
};

export default function EventDetailPage() {
  const id = useParams().id as string;
  const [d, setD] = useState<Detail | null>(null);
  const [plan, setPlan] = useState<PlanResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Events always draw on home stock, falling back to Andover. There is no
  // choice to make, so there is no control for it.
  const location = "home" as const;
  /**
   * "Already rung up through POS", answered once PER HALF.
   *
   * The till sells the two separately — a canvas can go over the counter with
   * no bag — so one shared list would skip a kit no POS sale ever took. The
   * two presses are usually days apart anyway, so each asks for itself.
   */
  const [skip, setSkip] = useState<Record<StockPart, Set<string>>>(
    { canvas: new Set(), kits: new Set() },
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/ticket-tailor/events/${id}`);
      if (!res.ok) throw new Error(`Could not load event (${res.status})`);
      const data: Detail = await res.json();
      setD(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load event");
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadPlan = useCallback(async () => {
    const qs = new URLSearchParams({ location });
    if (skip.canvas.size) qs.set("skipCanvas", [...skip.canvas].join(","));
    if (skip.kits.size) qs.set("skipKits", [...skip.kits].join(","));
    const res = await fetch(`/api/ticket-tailor/events/${id}/plan?${qs}`);
    if (res.ok) setPlan(await res.json());
  }, [id, location, skip]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (d) loadPlan(); }, [d, loadPlan]);

  /**
   * Which halves have come off the shelf.
   *
   * The two timestamps are the authority, not `state` — "confirmed" only says
   * that SOMETHING has been deducted, which is what the voids-and-late-signups
   * checks hang off. Reading it as "all done" is what would hide the half
   * still sitting on the shelf.
   */
  const parts: PartTimes<string> = useMemo(
    () => ({ canvas: d?.event.canvasConfirmedAt ?? null, kits: d?.event.kitsConfirmedAt ?? null }),
    [d],
  );

  const deduct = async (part: StockPart) => {
    if (!plan || !d) return;
    const n = plan.parts[part].total;
    const msg =
      `Deduct ${n} ${partNoun(part, n)} from home stock?\n\n` +
      (part === "kits"
        ? `Only the bags of thread — the canvases are a separate press.`
        : `Only the canvases — the bags of thread are a separate press.`) +
      `\n\nDo this once you have physically pulled them. You can undo it, but it changes real counts.`;
    if (!confirm(msg)) return;
    setBusy(true); setError(null); setNote(null);
    try {
      const res = await mutApi(`/api/ticket-tailor/events/${id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ part, location, skipDesignIds: [...skip[part]] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Failed (${res.status})`);
      setNote(
        `Deducted ${data.deducted} ${data.noun} from home.` +
        (data.shortLines ? ` ${data.shortLines} lines came up short — see below.` : "") +
        (data.skipped ? ` ${data.skipped} skipped as already sold through POS.` : ""),
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  /** `part` puts one half back; null puts everything back. */
  const undo = async (part: StockPart | null) => {
    const what = part ? `this event's ${partNoun(part, 2)}` : "all of this event's canvases and kits";
    if (!confirm(`Put ${what} back? Each unit returns to where it came from.`)) return;
    setBusy(true); setError(null); setNote(null);
    try {
      const res = await mutApi(
        `/api/ticket-tailor/events/${id}/confirm${part ? `?part=${part}` : ""}`,
        { method: "DELETE" },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Failed (${res.status})`);
      setNote(`Put back ${data.restoredCanvas} canvases and ${data.restoredKits} kits.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  const setOverride = async (ttTicketId: string, designId: string | null) => {
    setBusy(true);
    try {
      const res = await mutApi(`/api/ticket-tailor/tickets/${ttTicketId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrideDesignId: designId, overrideNote: designId ? "Swapped at the event" : null }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  const mapAnswer = async (answer: string, designId: string | null) => {
    setBusy(true);
    try {
      const res = await mutApi("/api/ticket-tailor/mappings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer, designId, needsKit: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed");
      setNote(`Mapped “${answer}”. ${data.ticketsReresolved} tickets updated.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  /**
   * Restore or deduct a single ticket.
   *
   * Both are per-ticket on purpose. A void after confirmation is NOT restored
   * automatically: the money came back but the canvas may have gone home with
   * the attendee, so putting stock back would invent it. Someone has to say.
   */
  const ticketStock = async (ttTicketId: string, action: "restore" | "deduct") => {
    setBusy(true); setError(null); setNote(null);
    try {
      const res = await mutApi(`/api/ticket-tailor/tickets/${ttTicketId}/${action}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Failed (${res.status})`);
      setNote(action === "restore"
        ? `Put back ${data.canvas} canvas and ${data.kits} kit${data.kits === 1 ? "" : "s"} of ${data.designName ?? "that design"}.`
        : `Deducted ${data.canvas} canvas and ${data.kits} kit${data.kits === 1 ? "" : "s"} of ${data.designName ?? "that design"}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  /** Leave every unanswered ticket out, for an event that is over and cannot
   *  be fixed — the canvas question was not always required. */
  const excludeUnanswered = async () => {
    const n = d?.plan.noAnswer ?? 0;
    if (!confirm(
      `Leave out ${n} ticket${n === 1 ? "" : "s"} with no canvas answer?\n\n` +
      `They stay on the attendee list, marked as left out, and this event stops ` +
      `asking about them. No stock moves either way.`,
    )) return;
    setBusy(true); setError(null);
    try {
      const res = await mutApi(`/api/ticket-tailor/events/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ excludeUnanswered: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed");
      setNote(`Left out ${data.excluded} ticket${data.excluded === 1 ? "" : "s"} with no canvas answer.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  const setExcluded = async (ttTicketId: string, excluded: boolean) => {
    setBusy(true); setError(null);
    try {
      const res = await mutApi(`/api/ticket-tailor/tickets/${ttTicketId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ excluded }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally { setBusy(false); }
  };

  const unlock = async () => {
    setBusy(true);
    try {
      await mutApi(`/api/ticket-tailor/events/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowHistoricalConfirm: true }),
      });
      await load();
    } finally { setBusy(false); }
  };

  const live = useMemo(() => (d?.attendees ?? []).filter((a) => !a.voidedAt && !a.orderCancelled), [d]);

  // Alphabetical at the door, signup order to see who booked first — each
  // readable from either end.
  const [attendeeSort, setAttendeeSort] = useState<AttendeeSort>(DEFAULT_ATTENDEE_SORT);
  const attendees = useMemo(
    () => sortAttendees(d?.attendees ?? [], attendeeSort),
    [d, attendeeSort],
  );
  const showingSignup = attendeeSortField(attendeeSort) === "signup";
  /**
   * Place in the signup queue, counted over LIVE tickets only.
   *
   * Voided and cancelled bookings stay on the list (greyed out) because they
   * are part of the record, but they did not take a place — numbering the rows
   * as rendered would tell the 12th person who actually signed up that three
   * cancellations came before them. Those rows get no number rather than a
   * wrong one. An excluded ticket still counts: it is a real signup whose
   * canvas simply cannot be known.
   */
  const signupPlace = useMemo(() => {
    const m = new Map<string, number>();
    let n = 0;
    // Always counted from the EARLIEST signup, never from the displayed order:
    // the first person to sign up is #1 whether the list runs first-to-last or
    // last-to-first. Numbering the rows as rendered would make the same
    // attendee #1 in one direction and #53 in the other.
    for (const a of sortAttendees(d?.attendees ?? [], "signup-asc")) {
      if (a.voidedAt || a.orderCancelled) continue;
      m.set(a.ttTicketId, ++n);
    }
    return m;
  }, [d]);

  if (loading) return <Shell><p className="text-slate-500">Loading…</p></Shell>;
  if (!d) return <Shell><p className="text-red-400">{error ?? "Not found"}</p></Shell>;

  return (
    <Shell
      crumb={d.event.name}
      right={
        <span className={`px-3 py-1 rounded-full text-sm font-medium ${
          allDeducted(parts) ? "bg-emerald-900/60 text-emerald-300"
          : anyDeducted(parts) ? "bg-amber-900/60 text-amber-200"
          : d.event.state === "historical" ? "bg-slate-700 text-slate-300"
          : "bg-sky-900/60 text-sky-300"}`}>
          {/* Half-deducted has to read as half-deducted. A canvas-only event
              badged "Stock deducted" is how the bags get forgotten. */}
          {allDeducted(parts)
            ? `Stock deducted ${d.event.confirmedAt ? new Date(d.event.confirmedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""}`
            : anyDeducted(parts)
              ? `${isDeducted(parts, "canvas") ? "Canvases" : "Kits"} deducted · ${isDeducted(parts, "canvas") ? "kits" : "canvases"} still to go`
              : d.event.state === "historical" ? "Historical" : "Stock not deducted"}
        </span>
      }
    >
      <div className="space-y-6">
        <div className="bg-slate-800 border border-slate-700 rounded-xl p-4">
          <h1 className="text-white text-lg font-semibold">{d.event.name}</h1>
          <p className="text-sm text-slate-400 mt-1">
            {new Date(d.event.startsAt).toLocaleString(undefined, {
              weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit",
            })}
            {d.event.venueName ? ` · ${d.event.venueName}` : ""}
          </p>
          <div className="flex gap-6 mt-3 text-sm flex-wrap">
            <Fact label="Tickets" value={String(live.length)} />
            <Fact label="Canvases needed" value={String(d.plan.totalCanvas)} />
            <Fact label="Kits needed" value={String(d.plan.totalKits)} />
            <Fact label="Ticket revenue" value={money(d.revenueCents)} />
            {d.plan.excluded > 0 && <Fact label="Voided / cancelled" value={String(d.plan.excluded)} />}
          </div>
        </div>

        {note && <p className="text-sm text-emerald-400 bg-emerald-950/40 border border-emerald-900 rounded-lg px-3 py-2">{note}</p>}
        {error && <p className="text-sm text-red-400 bg-red-950/40 border border-red-900 rounded-lg px-3 py-2">{error}</p>}

        {d.discrepancies.length > 0 && (
          <Card title="Needs a look">
            <ul className="space-y-2">
              {d.discrepancies.map((x, i) => (
                <li key={i} className="text-sm text-amber-300 bg-amber-950/30 border border-amber-900/60 rounded-lg px-3 py-2">
                  {x.message}
                  {x.kind === "historical_unconfirmed" && !d.event.allowHistoricalConfirm && (
                    <button onClick={unlock} disabled={busy}
                      className="ml-2 underline text-amber-200 hover:text-white disabled:opacity-50">
                      Allow deduction anyway
                    </button>
                  )}
                  {(x.kind === "voided_after_confirm" || x.kind === "override_changed_after_confirm") && (x.ttTicketIds ?? []).map((tid) => (
                    <button key={tid} onClick={() => ticketStock(tid, "restore")} disabled={busy}
                      className="min-h-10 md:min-h-0 ml-2 px-2 py-0.5 rounded bg-amber-900/60 text-amber-100 hover:bg-amber-800 text-xs disabled:opacity-50">
                      Put this one back
                    </button>
                  ))}
                  {x.kind === "no_answer" && (
                    <button onClick={excludeUnanswered} disabled={busy}
                      className="min-h-10 md:min-h-0 ml-2 px-2 py-0.5 rounded bg-amber-900/60 text-amber-100 hover:bg-amber-800 text-xs disabled:opacity-50">
                      Leave them out
                    </button>
                  )}
                  {x.kind === "new_ticket_after_confirm" && (
                    <span className="ml-2 inline-flex flex-wrap gap-1">
                      {(x.ttTicketIds ?? []).map((tid) => (
                        <button key={tid} onClick={() => ticketStock(tid, "deduct")} disabled={busy}
                          className="min-h-10 md:min-h-0 px-2 py-0.5 rounded bg-emerald-900/60 text-emerald-100 hover:bg-emerald-800 text-xs disabled:opacity-50">
                          Deduct {d.attendees.find((a) => a.ttTicketId === tid)?.attendeeName ?? tid}
                        </button>
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}

        {d.unmappedAnswers.length > 0 && (
          <Card title={`Canvas picks we don't recognise (${d.unmappedAnswers.length})`}
                subtitle="Match each one to a design — every ticket that gave that answer updates at once.">
            <div className="space-y-3">
              {d.unmappedAnswers.map((u) => (
                <div key={u.answer} className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-white text-sm">{u.answer}</p>
                    <p className="text-xs text-slate-500">{u.tickets} ticket{u.tickets === 1 ? "" : "s"}</p>
                  </div>
                  <DesignPicker onPick={(designId) => mapAnswer(u.answer, designId)} disabled={busy} />
                  <button onClick={() => mapAnswer(u.answer, null)} disabled={busy}
                    className="min-h-10 md:min-h-0 px-3 py-2 text-xs text-slate-400 hover:text-white disabled:opacity-50 whitespace-nowrap">
                    Not a canvas
                  </button>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card title="What to bring"
              subtitle={`Per design, against stock at home / market tote / Andover. Kits shown are thread sets.`}>
          {d.toBring.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing resolved yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-slate-500 text-left">
                    <th className="pb-2">Design</th>
                    <th className="pb-2 text-center">Tickets</th>
                    <th className="pb-2 text-center">Canvas</th>
                    <th className="pb-2 text-center">Kits</th>
                    <th className="pb-2">Canvas in stock</th>
                    <th className="pb-2">Kits in stock</th>
                  </tr>
                </thead>
                <tbody>
                  {d.toBring.map((t) => {
                    const s = t.stock;
                    const canvasTotal = s ? s.canvasHome + s.canvasMarket + s.canvasAndover : 0;
                    const kitTotal = s ? s.kitsHome + s.kitsMarket + s.kitsAndover : 0;
                    return (
                      <tr key={t.designId} className="border-t border-slate-700">
                        <td className="py-2 text-white">{t.designName ?? t.designId}</td>
                        <td className="py-2 text-center text-slate-300">{t.tickets}</td>
                        <td className={`py-2 text-center font-medium ${canvasTotal < t.canvas ? "text-red-400" : "text-white"}`}>{t.canvas}</td>
                        <td className={`py-2 text-center font-medium ${kitTotal < t.kits ? "text-red-400" : "text-white"}`}>{t.kits}</td>
                        <td className="py-2 text-slate-400">{s ? `${s.canvasHome} / ${s.canvasMarket} / ${s.canvasAndover}` : "—"}</td>
                        <td className="py-2 text-slate-400">
                          {s ? `${s.kitsHome} / ${s.kitsMarket} / ${s.kitsAndover}` : "—"}
                          {s?.kitPool && <span className="ml-1 text-xs text-sky-400">pool: {s.kitPool.name}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* One card per half. Canvases are pulled days ahead and the bags of
            thread are often made the night before, so each is deducted — and
            put back — on its own. */}
        {STOCK_PARTS.map((part) => (
          <PartCard
            key={part} part={part} plan={plan} deductions={d.deductions}
            deductedAt={parts[part]} location={d.event.confirmLocation ?? "home"}
            skip={skip[part]}
            setSkip={(next) => setSkip((prev) => ({ ...prev, [part]: next }))}
            posDay={d.event.posDay}
            onDeduct={() => deduct(part)} onUndo={() => undo(part)} busy={busy}
          />
        ))}

        {allDeducted(parts) && (
          <div className="text-right">
            <button onClick={() => undo(null)} disabled={busy}
              className="min-h-10 md:min-h-0 px-4 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 rounded-lg text-sm disabled:opacity-50">
              {busy ? "Working…" : "Undo both — put it all back"}
            </button>
          </div>
        )}

        <Card
          title={`Attendees (${d.attendees.length})`}
          right={
            <div className="flex items-center gap-1 text-xs">
              <span className="text-slate-500 mr-1">Sort</span>
              {(["name-asc", "signup-asc"] as const).map((fallback) => {
                const active = attendeeSortField(attendeeSort) === attendeeSortField(fallback);
                // The active button shows which way it is pointing and
                // reverses on a second click; the other starts from its own
                // ascending end rather than inheriting a direction.
                const shown = active ? attendeeSort : fallback;
                return (
                  <button
                    key={fallback}
                    type="button"
                    onClick={() => setAttendeeSort(active ? flipAttendeeSort(attendeeSort) : fallback)}
                    aria-pressed={active}
                    title={active ? "Click again to reverse" : `Sort by ${ATTENDEE_SORT_LABELS[fallback]}`}
                    className={`min-h-10 md:min-h-0 px-2 py-1 rounded-lg border transition-colors ${
                      active
                        ? "bg-sky-900/60 border-sky-500 text-sky-200"
                        : "bg-slate-800 border-slate-600 text-slate-400 hover:border-slate-400 hover:text-white"}`}
                  >
                    {ATTENDEE_SORT_LABELS[shown]}
                    {active && <span className="ml-1 text-sky-400/70">⇅</span>}
                  </button>
                );
              })}
            </div>
          }
        >
          <div className="space-y-1">
            {attendees.map((a) => (
              <div key={a.ttTicketId}
                   className={`flex flex-col sm:flex-row sm:items-center gap-2 py-2 border-b border-slate-700 last:border-0 ${
                     a.voidedAt || a.orderCancelled || a.excludedAt ? "opacity-50" : ""}`}>
                <div className="flex-1 min-w-0">
                  <p className="text-white text-sm">
                    {showingSignup && signupPlace.has(a.ttTicketId) && (
                      <span className="text-slate-500 tabular-nums mr-2">{signupPlace.get(a.ttTicketId)}.</span>
                    )}
                    {a.attendeeName ?? "(no name)"}
                    {(a.voidedAt || a.orderCancelled) && (
                      <span className="ml-2 text-xs text-slate-400">{a.voidedAt ? "voided" : "order cancelled"}</span>
                    )}
                    {a.excludedAt && !a.voidedAt && !a.orderCancelled && (
                      <span className="ml-2 text-xs text-slate-400" title={a.excludedReason ?? undefined}>left out</span>
                    )}
                  </p>
                  <p className="text-xs text-slate-500">
                    {a.orderNumber ?? "—"}
                    {showingSignup && (
                      <> · signed up {signupStamp(a.signedUpAt)}</>
                    )}
                    {a.canvasAnswer ? ` · picked “${a.canvasAnswer}”` : " · no canvas picked"}
                    {a.overrideDesignId ? " · overridden" : ""}
                  </p>
                </div>
                <div className="text-sm shrink-0">
                  {a.design
                    ? <span className="text-slate-200">{a.design.name} <span className="text-slate-500">{a.design.meshCount}ct</span></span>
                    : <span className="text-amber-400">{a.resolveStatus === "no_answer" ? "no answer" : "unmapped"}</span>}
                </div>
                <div className="shrink-0 flex items-center gap-2">
                  <DesignPicker onPick={(designId) => setOverride(a.ttTicketId, designId)} disabled={busy} label="Change" />
                  {a.overrideDesignId && (
                    <button onClick={() => setOverride(a.ttTicketId, null)} disabled={busy}
                      className="text-xs text-slate-500 hover:text-white disabled:opacity-50">reset</button>
                  )}
                  {!a.voidedAt && !a.orderCancelled && (
                    <button onClick={() => setExcluded(a.ttTicketId, !a.excludedAt)} disabled={busy}
                      className="text-xs text-slate-500 hover:text-white disabled:opacity-50 whitespace-nowrap">
                      {a.excludedAt ? "put back" : "leave out"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </Shell>
  );
}

/**
 * One half of an event's stock: the canvases, or the bags of thread.
 *
 * Deducted, it shows what came off and offers to put that half back. Still on
 * the shelf, it shows what it would take, where from, and what would fall
 * short. The two halves never share a button, because they are pulled days
 * apart and a single press is what used to force deducting bags that had not
 * been made yet.
 */
function PartCard({
  part, plan, deductions, deductedAt, location, skip, setSkip, posDay, onDeduct, onUndo, busy,
}: {
  part: StockPart;
  plan: PlanResp | null;
  deductions: Deduction[];
  deductedAt: string | null;
  location: string;
  skip: Set<string>; setSkip: (s: Set<string>) => void;
  posDay: string;
  onDeduct: () => void; onUndo: () => void; busy: boolean;
}) {
  const noun = partNoun(part, 2);

  if (deductedAt) {
    const rows = deductions.filter((r) => r.part === part);
    return (
      <Card
        title={`${PART_TITLE[part]} deducted`}
        subtitle={`${new Date(deductedAt).toLocaleString()} · from ${location} stock`}
      >
        <DeductionTable rows={rows} part={part} />
        <button onClick={onUndo} disabled={busy}
          className="min-h-10 md:min-h-0 mt-4 px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg text-sm disabled:opacity-50">
          {busy ? "Working…" : `Put the ${noun} back`}
        </button>
      </Card>
    );
  }

  if (!plan) return null;
  const p = plan.parts[part];
  /**
   * The POS question belongs on BOTH halves, and the ticks are per press.
   *
   * `skip` is local state sent with whichever button is pressed. The two
   * presses are usually days apart — different page loads — so a tick made
   * before deducting the canvases is simply gone by the time the kits are
   * deducted. Showing this only on the canvas half would mean the kits half
   * always sent an empty skip list and re-deducted bags the till already took;
   * POS sells kits as well as canvases (`posKits`), so there is nothing
   * canvas-specific about the question — but the KITS half only asks about
   * designs the till actually sold a kit of. A canvas-only POS sale took no
   * bag, so offering to skip its kit would be offering to lose one.
   */
  const posRows = plan.posOverlap.filter((o) => (part === "canvas" ? o.posUnits : o.posKits) > 0);
  const showPos = posRows.length > 0;

  return (
    <Card
      title={`${PART_TITLE[part]} — not deducted yet`}
      subtitle={part === "canvas"
        ? "Press this once the canvases are physically pulled. The bags of thread are a separate press."
        : "Press this once the bags of thread are made and packed. The canvases are a separate press."}
    >
      <p className="text-sm text-slate-400 mb-4">
        Taking from <span className="text-slate-200 font-medium">home stock</span>, falling back to
        Andover. The market tote is left alone — it is for craft markets.
      </p>

      {p.short.length > 0 && (
        <div className="mb-4 text-sm text-red-300 bg-red-950/30 border border-red-900/60 rounded-lg px-3 py-2">
          <p className="font-medium">Not enough {noun} for everything:</p>
          <ul className="mt-1 space-y-0.5">
            {p.short.map((l) => (
              <li key={l.designId}>{l.designName}: {l.short} short</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-red-400">
            Deducting anyway takes what is there and records the shortfall — it will not go negative.
          </p>
        </div>
      )}

      {showPos && (
        <div className="mb-4 text-sm bg-amber-950/30 border border-amber-900/60 rounded-lg px-3 py-2">
          <p className="text-amber-300 font-medium">
            These designs were also sold through Shopify POS on {posDay}
          </p>
          <p className="text-xs text-amber-400/90 mt-1">
            They may be the same ones rung up at the table, or extra things people bought.
            Tick any that were already deducted by the POS sale, so they are not taken twice.
            These ticks are for the {noun} only — the other half asks separately, because
            the till sells the two on their own.
          </p>
          <div className="mt-2 space-y-1">
            {posRows.map((o) => (
              <label key={o.designId} className="flex items-center gap-2 text-slate-300">
                <input type="checkbox" checked={skip.has(o.designId)} className="accent-amber-500"
                  onChange={(e) => {
                    const next = new Set(skip);
                    if (e.target.checked) next.add(o.designId); else next.delete(o.designId);
                    setSkip(next);
                  }} />
                <span>{o.designName}</span>
                <span className="text-xs text-slate-500">
                  {o.tickets} ticket{o.tickets === 1 ? "" : "s"} · POS sold{" "}
                  {part === "canvas" ? `${o.posUnits} canvases` : `${o.posKits} as kits`}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {plan.blockers.length > 0 && (
        <ul className="mb-4 text-sm text-amber-300 space-y-1">
          {plan.blockers.map((b, i) => <li key={i}>• {b}</li>)}
        </ul>
      )}

      <button onClick={onDeduct} disabled={busy || !p.canConfirm}
        className="min-h-10 md:min-h-0 px-5 py-3 bg-rose-900 hover:bg-rose-800 text-white rounded-lg font-medium disabled:opacity-40 disabled:cursor-not-allowed">
        {busy ? "Deducting…"
          : p.total > 0
            ? `Deduct ${p.total} ${partNoun(part, p.total)} from home`
            /* Nothing to take, but the half still has to be marked done:
               otherwise a later signup is reported as missing its kit forever. */
            : `No ${noun} on this event — mark them done`}
      </button>
      {p.skipped.length > 0 && (
        <p className="text-xs text-slate-500 mt-2">
          Skipping {p.skipped.map((sk) => sk.designName).join(", ")} — recorded as already sold through POS.
        </p>
      )}
    </Card>
  );
}

/** The audit rows of ONE half, totalled per design. */
function DeductionTable({ rows, part }: { rows: Deduction[]; part: StockPart }) {
  const live = rows.filter((r) => !r.reversedAt);
  const got = (r: Deduction) => (part === "canvas" ? r.canvasDeducted : r.kitsDeducted);
  const req = (r: Deduction) => (part === "canvas" ? r.canvasRequested : r.kitsRequested);
  const fromAndover = (r: Deduction) => (part === "canvas" ? r.canvasFromAndover : r.kitsFromAndover);

  const byDesign = new Map<string, { name: string; req: number; got: number; andover: number; skipped: number }>();
  for (const r of live) {
    const k = r.designName ?? "?";
    const e = byDesign.get(k) ?? { name: k, req: 0, got: 0, andover: 0, skipped: 0 };
    e.req += req(r); e.got += got(r); e.andover += fromAndover(r);
    if (r.skippedForPos) e.skipped++;
    byDesign.set(k, e);
  }
  const list = [...byDesign.values()].sort((a, b) => b.got - a.got);

  if (list.length === 0) {
    return <p className="text-sm text-slate-500">Nothing to take — recorded as done.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-slate-500 text-left">
            <th className="pb-2">Design</th>
            <th className="pb-2 text-center">{PART_TITLE[part]}</th>
            <th className="pb-2">From Andover</th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => {
            const short = r.got < r.req && !r.skipped;
            return (
              <tr key={r.name} className="border-t border-slate-700">
                <td className="py-2 text-white">
                  {r.name}
                  {r.skipped > 0 && <span className="ml-2 text-xs text-slate-500">skipped — POS</span>}
                </td>
                <td className={`py-2 text-center ${short ? "text-red-400 font-medium" : "text-slate-300"}`}>
                  {r.got}{short ? ` of ${r.req}` : ""}
                </td>
                <td className="py-2 text-slate-500">{r.andover || "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Shell({ children, crumb, right }: { children: React.ReactNode; crumb?: string; right?: React.ReactNode }) {
  return (
    <div className="dark min-h-screen bg-slate-900">
      <header className="bg-slate-800 border-b border-slate-700 sticky top-0 z-40 safe-area-top">
        <div className="max-w-5xl mx-auto px-3 md:px-4 pt-2"><SectionNav /></div>
        <div className="max-w-5xl mx-auto px-3 md:px-4 py-3 md:py-4 flex items-center justify-between gap-3">
          <Breadcrumb items={[{ label: "Events", href: "/events" }, ...(crumb ? [{ label: crumb }] : [])]} />
          {right}
        </div>
      </header>
      <div className="max-w-5xl mx-auto px-3 md:px-4 py-6">{children}</div>
    </div>
  );
}

function Card({ title, subtitle, right, children }: { title: string; subtitle?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-slate-800 border border-slate-700 rounded-xl">
      <div className="p-4 border-b border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-white font-semibold">{title}</h2>
          {subtitle && <p className="text-sm text-slate-400 mt-1">{subtitle}</p>}
        </div>
        {right}
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-white font-bold">{value}</p>
      <p className="text-xs text-slate-500">{label}</p>
    </div>
  );
}
