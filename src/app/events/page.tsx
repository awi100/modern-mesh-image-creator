"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import SectionNav from "@/components/SectionNav";
import { Breadcrumb } from "@/components/Breadcrumb";
import type { EventListRow } from "@/app/api/ticket-tailor/events/route";
// Type-only, so nothing from the server module is bundled into this client
// component — the import is erased at compile time.
import type { SyncResult } from "@/lib/ticket-tailor/sync";
import type { WebhookHealth } from "@/app/api/ticket-tailor/webhooks/route";
import { allDeducted, anyDeducted, isDeducted, type PartTimes } from "@/lib/ticket-tailor/parts";

/** What the sync route returns: a SyncResult, or { error } when it fails. */
type SyncResponse = SyncResult & { error?: string };

/**
 * Sip-and-stitch events from Ticket Tailor.
 *
 * Several can be selling at once, so this is a plain list rather than a "current
 * event" — soonest first, with the state badge doing the work of saying what,
 * if anything, needs doing.
 */
export default function EventsPage() {
  const [rows, setRows] = useState<EventListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [health, setHealth] = useState<WebhookHealth | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ticket-tailor/events");
      if (!res.ok) throw new Error(`Could not load events (${res.status})`);
      setRows(await res.json());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load events");
    } finally {
      setLoading(false);
    }

    // Separate request, and a failure here is swallowed: whether webhooks are
    // arriving is useful context, never a reason to fail the page that shows
    // what to pack.
    try {
      const res = await fetch("/api/ticket-tailor/webhooks");
      if (res.ok) setHealth(await res.json());
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const sync = async () => {
    setSyncing(true); setNote(null); setError(null);
    try {
      const res = await fetch("/api/ticket-tailor/sync", { method: "POST" });

      // Read as text first. The route returns JSON for every failure it can
      // see, so a non-JSON body means the function never got to return at all
      // — the platform killed it and sent its own HTML error page. Calling
      // res.json() straight away reported the parser's complaint instead
      // ("Unexpected token 'A', \"An error o\"... is not valid JSON"), which
      // names the symptom and hides the cause.
      const body = await res.text();
      let data: SyncResponse | null = null;
      try {
        data = body ? (JSON.parse(body) as SyncResponse) : null;
      } catch {
        throw new Error(
          res.status === 504 || /An error occurred|timed? ?out|TIMEOUT/i.test(body)
            ? "The sync ran out of time before it finished. Any events it did reach are up to date; sync a single event from its own page to catch the rest."
            : `Sync failed (${res.status}) and the server did not return JSON.`,
        );
      }
      if (!res.ok || !data) throw new Error(data?.error ?? `Sync failed (${res.status})`);

      // Per-event failures come back in `errors` with a 200, because one bad
      // event should not discard the others. Saying only what was synced would
      // report a partial sync as a clean one.
      // Ranked on fetch time, not on how long the loop waited for it: the
      // fetches overlap, so the event the loop happened to wait on is not
      // necessarily the expensive one.
      const slowest = [...(data.timings ?? [])].sort((a, b) => (b.fetchMs ?? b.ms) - (a.fetchMs ?? a.ms))[0];
      const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
      setNote(
        `Synced ${data.events} events, ${data.orders} orders, ${data.tickets} tickets` +
        // What was WRITTEN, not just seen. Two syncs in a row should write
        // almost nothing; a second run still writing hundreds of rows means the
        // unchanged-row comparison has stopped working, which no timing shows.
        (data.ticketsWritten === undefined
          ? "."
          : ` (${data.ordersWritten + data.ticketsWritten} changed).`) +
        // Upcoming events are synced first, so a partial run still has the ones
        // being packed for. Say which were left rather than implying a clean run.
        (data.timedOut
          ? ` Ran out of time before ${data.skipped.join(", ")} — sync those from their own pages.`
          : "") +
        // Which side the time went to, so a future slowdown does not have to be
        // diagnosed by guessing: reading from Ticket Tailor, or writing here.
        (slowest
          ? ` Slowest: ${slowest.name ?? slowest.ttEventId} — ${secs(slowest.fetchMs ?? 0)} reading Ticket Tailor, ${secs(slowest.writeMs ?? 0)} writing.`
          : "") +
        (data.masked ? ` ${data.masked} answers are hidden — the API key cannot read customer data.` : "") +
        (data.unmapped ? ` ${data.unmapped} picks are not mapped yet.` : "") +
        (data.errors?.length ? ` ${data.errors.length} problem${data.errors.length === 1 ? "" : "s"}: ${data.errors.join("; ")}` : ""),
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const { upcoming, past } = useMemo(() => {
    const now = Date.now();
    return {
      upcoming: rows.filter((r) => new Date(r.startsAt).getTime() >= now)
        .sort((a, b) => +new Date(a.startsAt) - +new Date(b.startsAt)),
      past: rows.filter((r) => new Date(r.startsAt).getTime() < now),
    };
  }, [rows]);

  return (
    <div className="dark min-h-screen bg-slate-900">
      <header className="bg-slate-800 border-b border-slate-700 sticky top-0 z-40 safe-area-top">
        <div className="max-w-5xl mx-auto px-3 md:px-4 pt-2"><SectionNav /></div>
        <div className="max-w-5xl mx-auto px-3 md:px-4 py-3 md:py-4 flex items-center justify-between gap-3">
          <Breadcrumb items={[{ label: "Events" }]} />
          <div className="flex items-center gap-2">
            <Link href="/events/mappings" className="px-3 py-2 text-sm text-slate-300 hover:text-white">
              Canvas mappings
            </Link>
            <button
              onClick={sync}
              disabled={syncing}
              className="min-h-10 md:min-h-0 px-4 py-2 bg-rose-900 hover:bg-rose-800 text-white rounded-lg text-sm font-medium disabled:opacity-50"
            >
              {syncing ? "Syncing…" : "Sync from Ticket Tailor"}
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-3 md:px-4 py-6 space-y-6">
        <h1 className="text-xl font-semibold text-white mb-2">Events</h1>
        <p className="text-sm text-slate-400">
          Signups come from Ticket Tailor. Syncing never changes stock — canvases and kits come
          off only when you open an event and press the deduct button, after you have pulled them.
        </p>

        <WebhookLine health={health} />

        {note && <p className="text-sm text-emerald-400 bg-emerald-950/40 border border-emerald-900 rounded-lg px-3 py-2">{note}</p>}
        {error && <p className="text-sm text-red-400 bg-red-950/40 border border-red-900 rounded-lg px-3 py-2">{error}</p>}

        {loading ? (
          <p className="text-slate-500">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-slate-400">
            No events yet. Press “Sync from Ticket Tailor”.
          </p>
        ) : (
          <>
            <Section title="Upcoming" rows={upcoming} empty="Nothing upcoming." />
            <Section title="Past" rows={past} empty="No past events." />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Whether Ticket Tailor is actually reaching us.
 *
 * Here because for five days it was not, and nothing on any page would have
 * said so — the deliveries arrived, were acknowledged, and did nothing. The
 * useful number is how recently one came in: a signup should show up without
 * anyone pressing Sync, so if the last delivery is older than the last sale,
 * the button is doing all the work again.
 */
function WebhookLine({ health }: { health: WebhookHealth | null }) {
  if (!health) return null;

  if (health.total === 0) {
    return (
      <p className="text-sm text-amber-300 bg-amber-950/30 border border-amber-900/60 rounded-lg px-3 py-2">
        No webhook has ever arrived, so signups only appear when you press Sync. The endpoint
        has to be registered in the Ticket Tailor dashboard.
      </p>
    );
  }

  const last = new Date(health.lastAt!);
  const mins = Math.round((Date.now() - last.getTime()) / 60000);
  const ago =
    mins < 1 ? "just now"
    : mins < 60 ? `${mins} min ago`
    : mins < 60 * 48 ? `${Math.round(mins / 60)}h ago`
    : `${Math.round(mins / 1440)} days ago`;

  // A week with no delivery is not proof of a fault — it may simply be a quiet
  // week — so this says what it knows and leaves the judgement alone.
  const quiet = health.recent === 0;

  return (
    <p className={`text-sm rounded-lg px-3 py-2 border ${
      quiet
        ? "text-amber-300 bg-amber-950/30 border-amber-900/60"
        : "text-slate-400 bg-slate-800/60 border-slate-700"
    }`}>
      Webhooks: last one {ago} ({health.lastEvent}).{" "}
      {quiet
        ? "Nothing in the last 7 days — if there have been signups since, they only landed because someone pressed Sync."
        : `${health.recent} in the last 7 days.`}
      {health.failed > 0 && ` ${health.failed} did not complete.`}
    </p>
  );
}

function Section({ title, rows, empty }: { title: string; rows: EventListRow[]; empty: string }) {
  return (
    <div>
      <h2 className="text-white font-semibold mb-3">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">{empty}</p>
      ) : (
        <div className="space-y-2">{rows.map((r) => <Row key={r.id} r={r} />)}</div>
      )}
    </div>
  );
}

function Row({ r }: { r: EventListRow }) {
  const needsAttention = r.unmapped > 0 || r.noAnswer > 0 || r.masked > 0;
  return (
    <Link
      href={`/events/${r.ttEventId}`}
      className="block bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 hover:border-slate-600"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-white font-medium">{r.name}</span>
            <StateBadge
              state={r.state}
              confirmedAt={r.confirmedAt}
              parts={{ canvas: r.canvasConfirmedAt, kits: r.kitsConfirmedAt }}
              needsAttention={needsAttention}
            />
          </div>
          <p className="text-sm text-slate-400 mt-0.5">
            {new Date(r.startsAt).toLocaleDateString(undefined, {
              weekday: "short", day: "numeric", month: "short", year: "numeric",
            })}
            {r.venueName ? ` · ${r.venueName}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-4 text-sm shrink-0">
          <Stat label="tickets" value={r.liveTickets} />
          {r.voided > 0 && <Stat label="voided" value={r.voided} tone="text-slate-500" />}
          {r.masked > 0 && <Stat label="hidden" value={r.masked} tone="text-red-400" />}
          {r.unmapped > 0 && <Stat label="unmapped" value={r.unmapped} tone="text-amber-400" />}
          {r.noAnswer > 0 && <Stat label="no answer" value={r.noAnswer} tone="text-amber-400" />}
          {r.excluded > 0 && <Stat label="left out" value={r.excluded} tone="text-slate-500" />}
          {r.deducted > 0 && <Stat label="deducted" value={r.deducted} tone="text-emerald-400" />}
        </div>
      </div>
    </Link>
  );
}

function Stat({ label, value, tone = "text-white" }: { label: string; value: number; tone?: string }) {
  return (
    <div className="text-center">
      <p className={`font-bold ${tone}`}>{value}</p>
      <p className="text-xs text-slate-500">{label}</p>
    </div>
  );
}

function StateBadge({ state, confirmedAt, parts, needsAttention }: {
  state: string; confirmedAt: string | null; parts: PartTimes<string>; needsAttention: boolean;
}) {
  // "Deducted" wins over everything: once stock has moved, that is the single
  // most important thing to know about an event.
  if (allDeducted(parts)) {
    return (
      <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-900/60 text-emerald-300">
        Deducted{confirmedAt ? ` ${new Date(confirmedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}
      </span>
    );
  }
  // Half of it. Badging this "Deducted" is how the other half gets forgotten,
  // and it outranks "needs attention" for the same reason the full state does.
  if (anyDeducted(parts)) {
    const done = isDeducted(parts, "canvas") ? "Canvases" : "Kits";
    const left = isDeducted(parts, "canvas") ? "kits" : "canvases";
    return (
      <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-900/60 text-amber-200"
            title={`${done} are off the shelf; the ${left} are not.`}>
        {done} only
      </span>
    );
  }
  if (needsAttention) {
    return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-900/60 text-amber-300">Needs attention</span>;
  }
  if (state === "historical") {
    return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-700 text-slate-300">Historical</span>;
  }
  return <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-sky-900/60 text-sky-300">Not deducted</span>;
}
