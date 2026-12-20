import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import type { Prisma } from "@prisma/client";

/**
 * GET /api/inventory/stock-history: the stock change log, newest first.
 *
 *   ?design=<id>   one design, plus its kit pool's rows when it has one
 *   ?supply=<id>   one supply
 *   ?q=<text>      name contains
 *   ?source=<s>    manual | order | ... | none (no reason given)
 *   ?before=<iso>  page back from here
 *   ?limit=<n>     default 200, max 1000
 *
 * A pooled design's kit counts live on its KitGroup, so the pool's rows are
 * part of that design's history. Leaving them out would make a kit sold from
 * the pool look like it vanished.
 */
export async function GET(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const sp = new URL(request.url).searchParams;
    const designId = sp.get("design");
    const supplyId = sp.get("supply");
    const q = sp.get("q")?.trim();
    const source = sp.get("source");
    const before = sp.get("before");
    const limit = Math.min(Math.max(parseInt(sp.get("limit") || "200", 10) || 200, 1), 1000);

    const and: Prisma.StockChangeWhereInput[] = [];
    let subject: { kind: "design" | "supply"; id: string; name: string; kitGroup: string | null } | null = null;

    if (designId) {
      const d = await prisma.design.findUnique({
        where: { id: designId },
        select: { id: true, name: true, kitGroupId: true, kitGroup: { select: { name: true } } },
      });
      subject = { kind: "design", id: designId, name: d?.name ?? designId, kitGroup: d?.kitGroup?.name ?? null };
      and.push({
        OR: [
          { entity: "design", entityId: designId },
          ...(d?.kitGroupId ? [{ entity: "kit_group", entityId: d.kitGroupId }] : []),
        ],
      });
    } else if (supplyId) {
      const s = await prisma.supply.findUnique({ where: { id: supplyId }, select: { name: true } });
      subject = { kind: "supply", id: supplyId, name: s?.name ?? supplyId, kitGroup: null };
      and.push({ entity: "supply", entityId: supplyId });
    }

    if (q) and.push({ entityName: { contains: q, mode: "insensitive" } });
    if (source === "none") and.push({ source: null });
    else if (source) and.push({ source });
    if (before) {
      const t = new Date(before);
      if (!Number.isNaN(t.getTime())) and.push({ createdAt: { lt: t } });
    }

    const rows = await prisma.stockChange.findMany({
      where: and.length ? { AND: and } : undefined,
      orderBy: { createdAt: "desc" },
      take: limit + 1,
    });

    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    return NextResponse.json({
      subject,
      rows: page,
      nextBefore: more ? page[page.length - 1].createdAt.toISOString() : null,
    });
  } catch (error) {
    console.error("Error fetching stock history:", error);
    return NextResponse.json({ error: "Failed to fetch stock history" }, { status: 500 });
  }
}
