import { describe, it, expect } from "vitest";
import {
  printVersionStatus,
  countAdjustedColors,
  parsePrintOverrides,
  sameOverrides,
} from "./print-version-status";
import { adjustColorForPrint } from "./print-compensation";
import { getDmcColorByNumber } from "./dmc-pearl-cotton";

/** The exact value the colours page would generate for a DMC number. */
function generated(dmcNumber: string): string {
  const color = getDmcColorByNumber(dmcNumber);
  if (!color) throw new Error(`no such colour ${dmcNumber}`);
  return adjustColorForPrint(color.hex);
}

describe("countAdjustedColors", () => {
  it("counts nothing when every value is the generated one", () => {
    // Opening the colours page writes exactly this map and saves it. Treating
    // a populated override map as "edited" would mark every design edited.
    const overrides = {
      "310": generated("310"),
      "909": generated("909"),
      BLANC: generated("BLANC"),
    };
    expect(countAdjustedColors(overrides)).toBe(0);
  });

  it("counts a colour moved off its generated value", () => {
    const overrides = { "310": generated("310"), "909": "#123456" };
    expect(countAdjustedColors(overrides)).toBe(1);
  });

  it("ignores hex case", () => {
    const overrides = { "310": generated("310").toUpperCase() };
    expect(countAdjustedColors(overrides)).toBe(0);
  });

  it("counts an entry for a colour that is not in the palette", () => {
    // The generator only ever writes palette colours, so this came from a hand.
    expect(countAdjustedColors({ "not-a-dmc": "#112233" })).toBe(1);
  });

  it("handles null and empty maps", () => {
    expect(countAdjustedColors(null)).toBe(0);
    expect(countAdjustedColors({})).toBe(0);
  });

  it("skips blank values rather than counting them", () => {
    expect(countAdjustedColors({ "310": "" })).toBe(0);
  });
});

describe("parsePrintOverrides", () => {
  it("parses a stored map", () => {
    expect(parsePrintOverrides('{"310":"#1F1F1F"}')).toEqual({ "310": "#1F1F1F" });
  });

  it("returns null for absent or unusable input", () => {
    expect(parsePrintOverrides(null)).toBeNull();
    expect(parsePrintOverrides("")).toBeNull();
    expect(parsePrintOverrides("not json")).toBeNull();
    expect(parsePrintOverrides("[1,2,3]")).toBeNull();
  });

  it("drops non-string values instead of throwing", () => {
    expect(parsePrintOverrides('{"310":"#1F1F1F","909":7}')).toEqual({ "310": "#1F1F1F" });
  });
});

describe("printVersionStatus", () => {
  it("reports no print version", () => {
    const s = printVersionStatus({ hasPrintVersion: false, overrides: null });
    expect(s.kind).toBe("none");
    expect(s.needsAttention).toBe(false);
  });

  it("calls a print version with no overrides at all untouched", () => {
    const s = printVersionStatus({ hasPrintVersion: true, overrides: null });
    expect(s.kind).toBe("default");
    // Nobody has reviewed the generated colours — that IS the thing to notice.
    expect(s.needsAttention).toBe(true);
  });

  it("calls generated-only overrides untouched", () => {
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": generated("310"), "909": generated("909") },
    });
    expect(s.kind).toBe("default");
    expect(s.adjustedCount).toBe(0);
  });

  it("reports adjusted colours that were never printed", () => {
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E", "909": generated("909") },
    });
    expect(s.kind).toBe("adjusted");
    expect(s.adjustedCount).toBe(1);
    expect(s.detail).toContain("1 print colour ");
  });

  it("pluralises the adjusted count", () => {
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E", "909": "#004400" },
    });
    expect(s.adjustedCount).toBe(2);
    expect(s.detail).toContain("2 print colours");
  });

  it("reports printed when the colours still match the print run", () => {
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E" },
      lastPrintedAt: "2026-11-20T10:00:00.000Z",
      printedOverrides: { "310": "#2e2e2e" },
    });
    expect(s.kind).toBe("printed");
    expect(s.needsAttention).toBe(false);
  });

  it("flags colours that have moved since the print export", () => {
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E" },
      lastPrintedAt: "2026-11-20T10:00:00.000Z",
      printedOverrides: { "310": "#1F1F1F" },
    });
    expect(s.kind).toBe("edited-since-print");
    expect(s.needsAttention).toBe(true);
  });

  it("does not flag a save that changed no colour", () => {
    // THE bug a timestamp test had: `PUT /api/designs/[id]` rewrites the print
    // version on every manual save and every 30s auto-save, so its updatedAt
    // moves whenever the design is merely opened. Only values count.
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E", "909": "#004400" },
      lastPrintedAt: "2026-11-20T10:00:00.000Z",
      printedOverrides: { "909": "#004400", "310": "#2E2E2E" },
    });
    expect(s.kind).toBe("printed");
  });

  it("counts an added or removed colour as an edit", () => {
    const added = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E", "909": "#004400" },
      lastPrintedAt: "2026-11-20T10:00:00.000Z",
      printedOverrides: { "310": "#2E2E2E" },
    });
    expect(added.kind).toBe("edited-since-print");

    const removed = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E" },
      lastPrintedAt: "2026-11-20T10:00:00.000Z",
      printedOverrides: { "310": "#2E2E2E", "909": "#004400" },
    });
    expect(removed.kind).toBe("edited-since-print");
  });

  it("says printed, not edited, when the caller looked up no snapshot", () => {
    // A caller that cannot supply the snapshot must not have a guess invented
    // for it: undefined means "unknown", which is not the same as "differs".
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E" },
      lastPrintedAt: "2026-11-20T10:00:00.000Z",
    });
    expect(s.kind).toBe("printed");
  });

  it("treats a print run with no overrides at all as a real snapshot", () => {
    // null IS an answer — "the generated colours went to the printer" — so a
    // later adjustment against it is an edit.
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E" },
      lastPrintedAt: "2026-11-20T10:00:00.000Z",
      printedOverrides: null,
    });
    expect(s.kind).toBe("edited-since-print");
  });

  it("accepts a Date for the print time", () => {
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: null,
      lastPrintedAt: new Date("2026-11-20T10:00:00.000Z"),
      printedOverrides: null,
    });
    expect(s.kind).toBe("printed");
  });

  it("ignores an unparseable timestamp instead of throwing", () => {
    const s = printVersionStatus({
      hasPrintVersion: true,
      overrides: { "310": "#2E2E2E" },
      lastPrintedAt: "nonsense",
    });
    expect(s.kind).toBe("adjusted");
  });

  it("always gives a label and a detail", () => {
    const cases = [
      { hasPrintVersion: false, overrides: null },
      { hasPrintVersion: true, overrides: null },
      { hasPrintVersion: true, overrides: { "310": "#2E2E2E" } },
      { hasPrintVersion: true, overrides: null, lastPrintedAt: "2026-01-01T00:00:00.000Z" },
      {
        hasPrintVersion: true,
        overrides: { "310": "#2E2E2E" },
        lastPrintedAt: "2026-01-01T00:00:00.000Z",
        printedOverrides: {},
      },
    ];
    for (const c of cases) {
      const s = printVersionStatus(c);
      expect(s.label.length, JSON.stringify(c)).toBeGreaterThan(0);
      expect(s.detail.length, JSON.stringify(c)).toBeGreaterThan(0);
    }
  });
});

describe("sameOverrides", () => {
  it("ignores key order and hex case", () => {
    expect(sameOverrides({ a: "#AABBCC", b: "#112233" }, { b: "#112233", a: "#aabbcc" })).toBe(true);
  });

  it("sees a changed, added or removed colour", () => {
    expect(sameOverrides({ a: "#AABBCC" }, { a: "#AABBCD" })).toBe(false);
    expect(sameOverrides({ a: "#AABBCC" }, { a: "#AABBCC", b: "#000000" })).toBe(false);
    expect(sameOverrides({ a: "#AABBCC", b: "#000000" }, { a: "#AABBCC" })).toBe(false);
  });

  it("treats null, undefined, {} and a blank value alike", () => {
    expect(sameOverrides(null, {})).toBe(true);
    expect(sameOverrides(undefined, null)).toBe(true);
    expect(sameOverrides({ a: "" }, {})).toBe(true);
    expect(sameOverrides({ a: "   " }, null)).toBe(true);
  });
});
