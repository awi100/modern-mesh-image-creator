import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { buildValuation, parseAsOf } from "@/lib/valuation";

/**
 * Freeze a count.
 *
 * The live columns keep moving — the first January sale changes what is on
 * hand — so the only way the 31 December figure survives is to copy it. The
 * quantities and values are written out row by row rather than recomputed on
 * read, and the labels are copied too, so renaming a design later cannot
 * rewrite what the return was filed on.
 */
export async function POST(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { asOf?: string | null; label?: string | null; note?: string | null };
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const asOf = parseAsOf(body.asOf ?? null);
  if (!asOf) return NextResponse.json({ error: "asOf must be YYYY-MM-DD" }, { status: 400 });

  const report = await buildValuation(prisma, asOf);
  const cat = (kind: string) => report.byCategory.find((c) => c.kind === kind);

  const snapshot = await prisma.inventorySnapshot.create({
    data: {
      asOf,
      label: body.label?.trim() || null,
      note: body.note?.trim() || null,
      method: "fifo",
      canvasValue: cat("canvas")?.value ?? 0,
      kitValue: cat("kit")?.value ?? 0,
      threadValue: cat("thread")?.value ?? 0,
      supplyValue: cat("supply")?.value ?? 0,
      totalValue: report.total,
      canvasUnits: cat("canvas")?.units ?? 0,
      kitUnits: cat("kit")?.units ?? 0,
      threadUnits: cat("thread")?.units ?? 0,
      supplyUnits: cat("supply")?.units ?? 0,
      uncoveredItems: report.uncoveredItems,
      uncoveredUnits: report.uncoveredUnits,
      lines: {
        create: report.rows.map((r) => ({
          kind: r.kind,
          designId: r.designId,
          kitGroupId: r.kitGroupId,
          supplyId: r.supplyId,
          threadKey: r.threadKey,
          label: r.label,
          onHand: r.onHand,
          covered: r.covered,
          uncovered: r.uncovered,
          value: r.value,
          avgUnitCost: r.avgUnitCost,
          estimated: r.estimated,
        })),
      },
    },
    select: { id: true, asOf: true, label: true, totalValue: true, createdAt: true },
  });

  return NextResponse.json({ snapshot, lines: report.rows.length });
}

/** List saved counts, or one in full with ?id=. */
export async function GET(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const id = request.nextUrl.searchParams.get("id");
  if (id) {
    const one = await prisma.inventorySnapshot.findUnique({
      where: { id },
      include: { lines: { orderBy: [{ kind: "asc" }, { label: "asc" }] } },
    });
    if (!one) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(one);
  }

  const snapshots = await prisma.inventorySnapshot.findMany({
    orderBy: { asOf: "desc" },
    take: 50,
    include: { _count: { select: { lines: true } } },
  });
  return NextResponse.json({ snapshots });
}
