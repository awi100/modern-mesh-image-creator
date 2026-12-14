import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { keyOf, OPENING_STOCK_DAY, type Costed, type ItemKey } from "@/lib/costing";
import { businessToday, startOfBusinessDay } from "@/lib/business-day";
import { buildValuation, parseAsOf } from "@/lib/valuation";

const KINDS: Costed[] = ["canvas", "kit", "supply", "thread"];

interface OpeningRequestItem {
  kind: Costed;
  designId?: string | null;
  kitGroupId?: string | null;
  supplyId?: string | null;
  threadKey?: string | null;
  /** Omit to take the row's suggested default rate. */
  unitCost?: number | null;
}

/**
 * Give uncovered stock an opening cost.
 *
 * Deliberately NOT automatic, and deliberately re-derived here rather than
 * trusting what the page sent:
 *
 * - The QUANTITY written is however many units are uncovered at the moment of
 *   the call, computed server-side. Pressing the button twice therefore writes
 *   nothing the second time, because the first press covered them. Taking a
 *   quantity from the client would double the valuation on a double-click, and
 *   an inflated inventory figure is the expensive direction on a tax return.
 * - A 13ct canvas is treated like any other. It is printed and invoiced by
 *   Sanhome; its thread bag is a separate DFS purchase against the kit column.
 *   This route used to refuse one, on the belief that the bag's cost already
 *   contained it — which left 1,047 intro canvases permanently unpriceable.
 * - Every layer is `source: "opening"`, `estimated: true`, and tagged with a
 *   batch id, so the figure can always be told apart from an invoiced one and
 *   a mistaken run can be undone with DELETE ?batch=.
 * - The layer is dated at the START OF THE BUSINESS, not at the moment of the
 *   call. This stock was already on the shelf; dating it today hid it from
 *   every count taken as of an earlier date and put it last in FIFO order
 *   instead of first. Pass `receivedAt` to override.
 */
export async function POST(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: {
    items?: OpeningRequestItem[];
    asOf?: string | null;
    note?: string | null;
    /** Apply each row's suggested rate to every uncovered row in a category. */
    applyDefaultsTo?: Costed | "all" | null;
    /** When this stock arrived. Defaults to the start of the business. */
    receivedAt?: string | null;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }

  const asOf = parseAsOf(body.asOf ?? null);
  if (!asOf) return NextResponse.json({ error: "asOf must be YYYY-MM-DD" }, { status: 400 });

  const receivedAt = startOfBusinessDay(body.receivedAt?.trim() || OPENING_STOCK_DAY);
  if (!receivedAt) {
    return NextResponse.json({ error: "receivedAt must be YYYY-MM-DD" }, { status: 400 });
  }
  if (receivedAt > asOf) {
    // Otherwise the run reports units written that the same valuation cannot
    // see, and the next press writes them all over again.
    return NextResponse.json(
      { error: "receivedAt is after asOf — the layer would fall outside the count it is for" },
      { status: 400 },
    );
  }

  const report = await buildValuation(prisma, asOf);
  const byKey = new Map(report.rows.map((r) => [r.key, r]));

  // Which rows are we being asked about?
  let requested: OpeningRequestItem[];
  if (body.applyDefaultsTo) {
    const want = body.applyDefaultsTo;
    requested = report.rows
      .filter((r) => r.uncovered > 0 && (want === "all" || r.kind === want))
      .map((r) => ({
        kind: r.kind,
        designId: r.designId,
        kitGroupId: r.kitGroupId,
        supplyId: r.supplyId,
        threadKey: r.threadKey,
      }));
  } else if (Array.isArray(body.items) && body.items.length > 0) {
    requested = body.items;
  } else {
    return NextResponse.json(
      { error: "Send items[] or applyDefaultsTo" },
      { status: 400 },
    );
  }

  // Dated by the day the run happened, which is what an undo is looked up by.
  const batch = `batch-${businessToday()}-${Math.random().toString(36).slice(2, 8)}`;
  const written: { key: string; label: string; quantity: number; unitCost: number }[] = [];
  const skipped: { key: string; reason: string }[] = [];
  const data: {
    kind: string;
    designId: string | null;
    kitGroupId: string | null;
    supplyId: string | null;
    threadKey: string | null;
    quantity: number;
    remaining: number;
    landedUnitCost: number;
    receivedAt: Date;
    source: string;
    estimated: boolean;
    notes: string;
  }[] = [];

  for (const item of requested) {
    if (!KINDS.includes(item.kind)) {
      skipped.push({ key: String(item.kind), reason: `unknown kind "${item.kind}"` });
      continue;
    }
    const key: ItemKey = {
      kind: item.kind,
      designId: item.designId ?? null,
      kitGroupId: item.kitGroupId ?? null,
      supplyId: item.supplyId ?? null,
      threadKey: item.threadKey ?? null,
    };
    const id = keyOf(key);
    const row = byKey.get(id);

    if (!row) {
      skipped.push({ key: id, reason: "no stock on hand as of this date — nothing to value" });
      continue;
    }
    if (row.uncovered <= 0) {
      skipped.push({ key: id, reason: "already covered by cost layers" });
      continue;
    }

    const unitCost = item.unitCost ?? row.defaultUnitCost;
    if (unitCost == null || !Number.isFinite(unitCost) || unitCost < 0) {
      skipped.push({
        key: id,
        reason:
          item.unitCost == null
            ? "no default rate can be derived for this item — enter a cost"
            : "unitCost must be a number >= 0",
      });
      continue;
    }

    data.push({
      kind: key.kind,
      designId: key.designId ?? null,
      kitGroupId: key.kitGroupId ?? null,
      supplyId: key.supplyId ?? null,
      threadKey: key.threadKey ?? null,
      quantity: row.uncovered,
      remaining: row.uncovered,
      landedUnitCost: unitCost,
      receivedAt,
      source: "opening",
      estimated: true,
      notes: `${batch} · opening cost for stock with no invoice${body.note ? ` · ${body.note}` : ""}`,
    });
    written.push({ key: id, label: row.label, quantity: row.uncovered, unitCost });
  }

  if (data.length > 0) {
    // One request, not one per row — see CLAUDE.md on why sequential writes to
    // this database are the slow part.
    await prisma.costLayer.createMany({ data });
  }

  return NextResponse.json({
    batch: data.length > 0 ? batch : null,
    receivedAt: receivedAt.toISOString(),
    written,
    skipped,
    totalUnits: written.reduce((s, w) => s + w.quantity, 0),
    totalValue: Math.round(written.reduce((s, w) => s + w.quantity * w.unitCost, 0) * 100) / 100,
  });
}

/** Undo one application of opening costs. Only ever touches source="opening". */
export async function DELETE(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const batch = request.nextUrl.searchParams.get("batch");
  if (!batch || !/^batch-\d{4}-\d{2}-\d{2}-[a-z0-9]{1,12}$/.test(batch)) {
    return NextResponse.json(
      { error: "batch is required and must be a batch id this route issued" },
      { status: 400 },
    );
  }
  // Narrow on purpose: an estimated opening layer this route tagged, and
  // nothing else. A purchase layer is evidence of a supplier invoice and is
  // never deleted here.
  const result = await prisma.costLayer.deleteMany({
    where: { source: "opening", estimated: true, lineId: null, notes: { startsWith: batch } },
  });
  return NextResponse.json({ batch, deleted: result.count });
}
