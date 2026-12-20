import { describe, it, expect } from "vitest";
import {
  describeDesignPatch,
  describeSupplyPatch,
  pageFromReferer,
  manualNote,
  orderNote,
  stockDiff,
  sourceLabel,
  unloggedGaps,
  type LogRow,
} from "./stock-log";
import { stockLogStatements, STOCK_LOG_TABLES } from "./stock-log-sql";

describe("describeDesignPatch", () => {
  it("describes an outright set, the write most worth explaining later", () => {
    expect(describeDesignPatch({ canvasPrinted: 0 })).toBe("Set home canvases to 0");
    expect(describeDesignPatch({ kitsAndover: 44 })).toBe("Set Andover kits to 44");
  });

  it("describes a move in both directions", () => {
    expect(describeDesignPatch({ canvasMove: { kind: "kit", from: "andover", to: "home", qty: 6 } }))
      .toBe("Moved 6 kits Andover → home");
    expect(describeDesignPatch({ canvasMove: { from: "home", to: "market", qty: 1 } }))
      .toBe("Moved 1 canvas home → tote");
    expect(describeDesignPatch({ andoverTransferDelta: 3 })).toBe("Moved 3 canvases Andover → home");
    expect(describeDesignPatch({ andoverTransferDelta: -2 })).toBe("Moved 2 canvases home → Andover");
    expect(describeDesignPatch({ marketTransferCanvasDelta: -1 })).toBe("Moved 1 canvas tote → home");
    expect(describeDesignPatch({ marketTransferKitsDelta: 4 })).toBe("Moved 4 kits home → tote");
  });

  it("describes a signed adjustment", () => {
    expect(describeDesignPatch({ canvasPrintedDelta: -1 })).toBe("Home canvases −1");
    expect(describeDesignPatch({ marketKitsDelta: 2 })).toBe("Tote kits +2");
  });

  it("joins several, and ignores fields that are not stock", () => {
    expect(describeDesignPatch({ name: "x", canvasPrintedDelta: 1, kitsReadyDelta: 1 }))
      .toBe("Home canvases +1; Home kits +1");
    expect(describeDesignPatch({ name: "x", folderId: null })).toBe("");
  });

  it("does not describe a zero delta as a change", () => {
    expect(describeDesignPatch({ canvasPrintedDelta: 0 })).toBe("");
  });
});

describe("describeSupplyPatch", () => {
  it("covers sets, transfers and the thread pile", () => {
    expect(describeSupplyPatch({ quantity: 5 })).toBe("Set home to 5");
    expect(describeSupplyPatch({ andoverTransferDelta: 1 })).toBe("Moved 1 unit Andover → home");
    expect(describeSupplyPatch({ marketTransferDelta: -2 })).toBe("Moved 2 units tote → home");
    expect(describeSupplyPatch({ threadTransferDelta: 3 })).toBe("Moved 3 skeins kit thread → retail bin");
    expect(describeSupplyPatch({ quantityDelta: -1 })).toBe("Home −1");
    expect(describeSupplyPatch({ name: "Bag" })).toBe("");
  });
});

describe("pageFromReferer", () => {
  it("keeps the path and the tab, which tells Market from Inventory", () => {
    expect(pageFromReferer("http://localhost:3000/inventory?tab=market&view=pack")).toBe("/inventory?tab=market");
    expect(pageFromReferer("https://x.app/orders")).toBe("/orders");
  });
  it("returns null for no header or a bad one", () => {
    expect(pageFromReferer(null)).toBeNull();
    expect(pageFromReferer("not a url")).toBeNull();
  });
});

describe("notes", () => {
  it("manualNote names the page when known", () => {
    expect(manualNote("Set home canvases to 16", "/orders")).toBe("Set home canvases to 16 (on /orders)");
    expect(manualNote("", null)).toBe("Edited stock");
  });
  it("orderNote says where the sale drew from, and labels only the exceptions", () => {
    expect(orderNote("#4878", "online", "webhook")).toBe("Order #4878 · online · via Shopify fulfilment webhook");
    expect(orderNote("#4831", "online", "sync", "wholesale")).toBe("Order #4831 · online · wholesale · via order sync");
    expect(orderNote("#1", "market", "fulfill", "retail")).toBe("Order #1 · market tote · via Fulfil on the Orders page");
  });
});

describe("stockDiff", () => {
  const before = { canvasHome: 19, canvasTote: 4, canvasAndover: 0, kitsHome: 6, kitsTote: 4, kitsAndover: 44 };

  it("lists only the counters that moved, in display order", () => {
    const after = { ...before, canvasHome: 0, kitsAndover: 43 };
    expect(stockDiff(before, after)).toEqual([
      { key: "canvasHome", label: "Canvases · home", before: 19, after: 0, change: -19 },
      { key: "kitsAndover", label: "Kits · Andover", before: 44, after: 43, change: -1 },
    ]);
  });

  it("reads an insert as from zero and a delete as to zero", () => {
    expect(stockDiff(null, { home: 3, tote: 0, andover: 0 })).toEqual([
      { key: "home", label: "Home", before: 0, after: 3, change: 3 },
    ]);
    expect(stockDiff({ home: 0, tote: 2, andover: 0 }, null)).toEqual([
      { key: "tote", label: "Tote", before: 2, after: 0, change: -2 },
    ]);
  });

  it("is empty when nothing moved", () => {
    expect(stockDiff(before, { ...before })).toEqual([]);
  });
});

describe("sourceLabel", () => {
  it("says plainly when the writer gave no reason", () => {
    expect(sourceLabel(null)).toBe("No reason given");
    expect(sourceLabel("manual")).toBe("By hand");
    expect(sourceLabel("something-new")).toBe("something-new");
  });
});

describe("unloggedGaps", () => {
  const row = (id: string, entityId: string, b: number, a: number): LogRow => ({
    id, entity: "design", entityId, before: { canvasHome: b }, after: { canvasHome: a },
  });

  it("is silent when each row starts where the previous one ended", () => {
    // Newest first: 16 -> 15, then 15 -> 14.
    expect(unloggedGaps([row("c", "d1", 15, 14), row("b", "d1", 16, 15), row("a", "d1", 0, 16)]).size).toBe(0);
  });

  it("flags a count that moved between two rows, on the later row", () => {
    // Ended at 15, next change found 12: three went somewhere unlogged.
    const gaps = unloggedGaps([row("b", "d1", 12, 11), row("a", "d1", 16, 15)]);
    expect([...gaps.keys()]).toEqual(["b"]);
    expect(gaps.get("b")).toEqual([{ key: "canvasHome", label: "Canvases · home", before: 15, after: 12, change: -3 }]);
  });

  it("compares a row only with the same thing's previous row", () => {
    // d2 sits between the two d1 rows and must not be compared with either.
    const gaps = unloggedGaps([row("c", "d1", 15, 14), row("b", "d2", 100, 99), row("a", "d1", 16, 15)]);
    expect(gaps.size).toBe(0);
  });

  it("never flags the oldest row it was given", () => {
    expect(unloggedGaps([row("a", "d1", 50, 49)]).size).toBe(0);
  });
});

describe("trigger SQL", () => {
  const sql = stockLogStatements();

  it("never drops anything: every statement is CREATE OR REPLACE", () => {
    for (const s of sql) {
      expect(s.trim()).toMatch(/^CREATE OR REPLACE (FUNCTION|TRIGGER)/);
      expect(s).not.toMatch(/\bDROP\b|\bTRUNCATE\b|\bDELETE FROM\b/i);
    }
  });

  it("puts an update trigger and an insert/delete trigger on each stock table", () => {
    expect(sql).toHaveLength(1 + STOCK_LOG_TABLES.length * 2);
    for (const [table, cols] of STOCK_LOG_TABLES) {
      const update = sql.find((s) => s.includes(`ON "${table}"`) && s.includes("AFTER UPDATE OF"));
      expect(update).toBeDefined();
      for (const c of cols) expect(update).toContain(`"${c}"`);
    }
  });

  it("does not read pixelData: a design snapshot names its counters one by one", () => {
    expect(sql[0]).not.toMatch(/to_jsonb\(\s*(NEW|OLD)\s*\)/i);
    expect(sql[0]).not.toContain("pixelData");
  });

  it("cannot fail the write it is logging", () => {
    expect(sql[0]).toMatch(/EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/);
  });
});
