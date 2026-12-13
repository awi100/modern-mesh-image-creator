import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthenticated } from "@/lib/session";
import { buildValuation, parseAsOf, toCsv } from "@/lib/valuation";

/**
 * Inventory at cost.
 *
 * `asOf` filters the COST LAYERS, not the quantities — see the note at the top
 * of lib/valuation.ts. Pass `format=csv` for the spreadsheet.
 */
export async function GET(request: NextRequest) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const asOf = parseAsOf(request.nextUrl.searchParams.get("asOf"));
  if (!asOf) {
    return NextResponse.json({ error: "asOf must be YYYY-MM-DD" }, { status: 400 });
  }

  try {
    const report = await buildValuation(prisma, asOf);

    if (request.nextUrl.searchParams.get("format") === "csv") {
      return new NextResponse(toCsv(report), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="inventory-at-cost-${report.asOf}.csv"`,
        },
      });
    }

    return NextResponse.json(report);
  } catch (error) {
    console.error("Valuation failed:", error);
    return NextResponse.json({ error: "Failed to value inventory" }, { status: 500 });
  }
}
