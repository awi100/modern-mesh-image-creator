/**
 * The stock change log: what moved, when, and why.
 *
 * A database trigger writes the rows (src/lib/stock-log-sql.ts). The app only
 * says WHY, by labelling the transaction before it writes. That split is
 * deliberate: the trigger records every change whoever makes it, including
 * scripts and direct SQL, and a writer that forgets to label still leaves a
 * row. It just reads "no reason given" instead of vanishing.
 *
 * Client-safe: the only Prisma import is a type, so the history page can use
 * the formatting helpers below.
 */

import type { Prisma } from "@prisma/client";

export type StockSource =
  | "manual"
  | "order"
  | "order-undo"
  | "event"
  | "event-undo"
  | "receipt"
  | "receipt-reversal"
  | "script";

export type StockEntity = "design" | "kit_group" | "supply";

/** Longest note kept. A note is a sentence, not a payload. */
const NOTE_MAX = 300;

/**
 * Say why the stock writes in this transaction are happening.
 *
 * Must run INSIDE the same transaction as the writes. The settings are
 * transaction-local (`set_config(..., true)`), which is also what makes them
 * safe behind pgbouncer in transaction mode: a session-level setting would
 * leak into whichever client got the connection next. Calling it again later
 * in the same transaction relabels everything after that point, which is how
 * one sync transaction can label each order it processes.
 */
export async function labelStockChange(
  tx: Prisma.TransactionClient,
  source: StockSource,
  note?: string | null,
): Promise<void> {
  const n = (note ?? "").slice(0, NOTE_MAX);
  await tx.$executeRaw`SELECT set_config('mm.stock_source', ${source}, true), set_config('mm.stock_note', ${n}, true)`;
}

/* -------------------------------------------------------------------------- */
/* Describing a request                                                        */
/* -------------------------------------------------------------------------- */

const LOC_WORD: Record<string, string> = { home: "home", market: "tote", andover: "Andover" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const signed = (n: number) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);

function moveText(n: number, unit: [string, string], pos: [string, string]): string {
  // A positive delta moves pos[0] -> pos[1], a negative one the reverse.
  const [from, to] = n >= 0 ? pos : [pos[1], pos[0]];
  return `Moved ${plural(Math.abs(n), unit[0], unit[1])} ${from} → ${to}`;
}

const CANVAS: [string, string] = ["canvas", "canvases"];
const KIT: [string, string] = ["kit", "kits"];

type Body = Record<string, unknown>;
const num = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

/**
 * What a PATCH /api/designs/[id] body asked for, in words. Only the stock
 * fields are described; a body that touches none returns "".
 *
 * What was REQUESTED, not what happened: a move of 5 from a bucket holding 3
 * moves 3. The row's before/after says what happened, and the two side by side
 * is how a clamp shows up.
 */
export function describeDesignPatch(body: Body): string {
  const parts: string[] = [];

  const mv = body.canvasMove as { kind?: string; from?: string; to?: string; qty?: unknown } | undefined;
  if (mv && typeof mv === "object") {
    const q = num(mv.qty) ?? 0;
    const unit = mv.kind === "kit" ? KIT : CANVAS;
    parts.push(`Moved ${plural(q, unit[0], unit[1])} ${LOC_WORD[mv.from ?? ""] ?? mv.from} → ${LOC_WORD[mv.to ?? ""] ?? mv.to}`);
  }

  const sets: [string, string][] = [
    ["canvasPrinted", "home canvases"],
    ["marketCanvasPrinted", "tote canvases"],
    ["canvasAndover", "Andover canvases"],
    ["kitsReady", "home kits"],
    ["marketKitsReady", "tote kits"],
    ["kitsAndover", "Andover kits"],
  ];
  for (const [field, words] of sets) {
    const n = num(body[field]);
    if (n !== null) parts.push(`Set ${words} to ${n}`);
  }

  const transfers: [string, [string, string], [string, string]][] = [
    ["andoverTransferDelta", CANVAS, ["Andover", "home"]],
    ["marketTransferCanvasDelta", CANVAS, ["home", "tote"]],
    ["marketTransferKitsDelta", KIT, ["home", "tote"]],
  ];
  for (const [field, unit, pos] of transfers) {
    const n = num(body[field]);
    if (n) parts.push(moveText(n, unit, pos));
  }

  const deltas: [string, string][] = [
    ["canvasPrintedDelta", "Home canvases"],
    ["kitsReadyDelta", "Home kits"],
    ["marketCanvasDelta", "Tote canvases"],
    ["marketKitsDelta", "Tote kits"],
    ["canvasAndoverDelta", "Andover canvases"],
    ["kitsAndoverDelta", "Andover kits"],
  ];
  for (const [field, words] of deltas) {
    const n = num(body[field]);
    if (n) parts.push(`${words} ${signed(n)}`);
  }

  return parts.join("; ");
}

/** The same, for PATCH /api/supplies/[id]. */
export function describeSupplyPatch(body: Body): string {
  const parts: string[] = [];
  const unit: [string, string] = ["unit", "units"];

  const sets: [string, string][] = [
    ["quantity", "home"],
    ["marketQuantity", "tote"],
    ["andoverQuantity", "Andover"],
  ];
  for (const [field, words] of sets) {
    const n = num(body[field]);
    if (n !== null) parts.push(`Set ${words} to ${n}`);
  }

  const transfers: [string, [string, string], [string, string]][] = [
    ["andoverTransferDelta", unit, ["Andover", "home"]],
    ["marketTransferDelta", unit, ["home", "tote"]],
    ["threadTransferDelta", ["skein", "skeins"], ["kit thread", "retail bin"]],
  ];
  for (const [field, u, pos] of transfers) {
    const n = num(body[field]);
    if (n) parts.push(moveText(n, u, pos));
  }

  const deltas: [string, string][] = [
    ["quantityDelta", "Home"],
    ["andoverQuantityDelta", "Andover"],
  ];
  for (const [field, words] of deltas) {
    const n = num(body[field]);
    if (n) parts.push(`${words} ${signed(n)}`);
  }

  return parts.join("; ");
}

/**
 * Which page sent a request, from its Referer: "/inventory?tab=market".
 *
 * Only the path and the `tab` parameter, which is what tells the Market view
 * from Inventory. The rest of a query string is noise in a log line. Returns
 * null for a missing or unparseable header (a script, curl).
 */
export function pageFromReferer(referer: string | null | undefined): string | null {
  if (!referer) return null;
  try {
    const u = new URL(referer);
    const tab = u.searchParams.get("tab");
    return tab ? `${u.pathname}?tab=${tab}` : u.pathname;
  } catch {
    return null;
  }
}

/** A manual-change note: what was asked for, and where from. */
export function manualNote(description: string, page: string | null): string {
  const what = description || "Edited stock";
  return page ? `${what} (on ${page})` : what;
}

const VIA_WORD: Record<string, string> = {
  fulfill: "Fulfil on the Orders page",
  webhook: "Shopify fulfilment webhook",
  sync: "order sync",
  undo: "Undo on the Orders page",
};

/** A sale's note: "Order #4878 · online · via order sync". */
export function orderNote(
  orderNumber: string,
  bucket: "market" | "online",
  via: "fulfill" | "webhook" | "sync" | "undo",
  kind?: string | null,
): string {
  const where = bucket === "market" ? "market tote" : "online";
  const why = kind && kind !== "retail" ? ` · ${kind}` : "";
  return `Order ${orderNumber} · ${where}${why} · via ${VIA_WORD[via]}`;
}

/* -------------------------------------------------------------------------- */
/* Reading a row                                                               */
/* -------------------------------------------------------------------------- */

export type Counts = Record<string, number>;

/** Display order and wording of every key the trigger writes. */
export const STOCK_KEYS: { key: string; label: string }[] = [
  { key: "canvasHome", label: "Canvases · home" },
  { key: "canvasTote", label: "Canvases · tote" },
  { key: "canvasAndover", label: "Canvases · Andover" },
  { key: "kitsHome", label: "Kits · home" },
  { key: "kitsTote", label: "Kits · tote" },
  { key: "kitsAndover", label: "Kits · Andover" },
  { key: "home", label: "Home" },
  { key: "tote", label: "Tote" },
  { key: "andover", label: "Andover" },
];

export interface StockDelta {
  key: string;
  label: string;
  before: number;
  after: number;
  change: number;
}

/**
 * The counters a row changed. An insert reads as "from 0", a delete as "to 0",
 * because that is what the shelf saw.
 */
export function stockDiff(before: Counts | null, after: Counts | null): StockDelta[] {
  const out: StockDelta[] = [];
  for (const { key, label } of STOCK_KEYS) {
    const inBefore = before != null && key in before;
    const inAfter = after != null && key in after;
    if (!inBefore && !inAfter) continue;
    const b = inBefore ? Number(before![key]) : 0;
    const a = inAfter ? Number(after![key]) : 0;
    if (a !== b) out.push({ key, label, before: b, after: a, change: a - b });
  }
  return out;
}

export const SOURCE_LABEL: Record<string, string> = {
  manual: "By hand",
  order: "Order",
  "order-undo": "Order undone",
  event: "Event",
  "event-undo": "Event undone",
  receipt: "Received",
  "receipt-reversal": "Receipt reversed",
  script: "Script",
};

/** The badge for a row. Null means the writer gave no reason. */
export function sourceLabel(source: string | null | undefined): string {
  if (!source) return "No reason given";
  return SOURCE_LABEL[source] ?? source;
}

export interface LogRow {
  id: string;
  entity: string;
  entityId: string;
  before: Counts | null;
  after: Counts | null;
}

/**
 * Where a count moved with no row to say so.
 *
 * Rows come newest first. For each row, the next older row for the SAME thing
 * should have left the counts exactly where this one found them. If not,
 * something changed them unlogged: before the log existed, or while the trigger
 * was off. Returns the row id, mapped to what moved in between.
 *
 * Only compares within what it is given. The oldest row of a page has no
 * predecessor to check against, so it is never flagged.
 */
export function unloggedGaps(rowsNewestFirst: LogRow[]): Map<string, StockDelta[]> {
  const gaps = new Map<string, StockDelta[]>();
  const olderOf = new Map<string, LogRow>(); // key -> the row seen just after (older)
  for (let i = rowsNewestFirst.length - 1; i >= 0; i--) {
    const row = rowsNewestFirst[i];
    const key = `${row.entity}:${row.entityId}`;
    const older = olderOf.get(key);
    if (older && row.before && older.after) {
      const d = stockDiff(older.after, row.before);
      if (d.length) gaps.set(row.id, d);
    }
    olderOf.set(key, row);
  }
  return gaps;
}
