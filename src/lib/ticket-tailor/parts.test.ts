import { describe, it, expect } from "vitest";
import {
  STOCK_PARTS,
  allDeducted,
  anyDeducted,
  firstDeductedAt,
  isDeducted,
  parseStockPart,
  partNoun,
  partTimes,
  pendingParts,
  rowIsPart,
  stateFor,
  withoutPart,
} from "./parts";

const EARLY = new Date("2026-12-10T09:00:00Z");
const LATE = new Date("2026-12-13T22:00:00Z");

describe("parsing a part", () => {
  it("takes only the two real names", () => {
    expect(parseStockPart("canvas")).toBe("canvas");
    expect(parseStockPart("kits")).toBe("kits");
  });

  it("refuses anything else, an absent value included", () => {
    // A missing part must NOT fall back to one of them: a request meaning
    // "undo everything" would then quietly undo half of it.
    expect(parseStockPart(undefined)).toBeNull();
    expect(parseStockPart(null)).toBeNull();
    expect(parseStockPart("")).toBeNull();
    expect(parseStockPart("both")).toBeNull();
    expect(parseStockPart("kit")).toBeNull();
    expect(parseStockPart("Canvas")).toBeNull();
  });
});

describe("reading the two halves", () => {
  it("reports each half independently", () => {
    const p = partTimes({ canvasConfirmedAt: EARLY, kitsConfirmedAt: null });
    expect(isDeducted(p, "canvas")).toBe(true);
    expect(isDeducted(p, "kits")).toBe(false);
    expect(anyDeducted(p)).toBe(true);
    expect(allDeducted(p)).toBe(false);
    expect(pendingParts(p)).toEqual(["kits"]);
  });

  it("handles kits-first just as well as canvas-first", () => {
    // Nothing orders the two halves. Making the bags before pulling the
    // canvases is an ordinary week.
    const p = partTimes({ canvasConfirmedAt: null, kitsConfirmedAt: EARLY });
    expect(isDeducted(p, "kits")).toBe(true);
    expect(isDeducted(p, "canvas")).toBe(false);
    expect(pendingParts(p)).toEqual(["canvas"]);
  });

  it("knows an untouched event and a finished one", () => {
    const none = partTimes({ canvasConfirmedAt: null, kitsConfirmedAt: null });
    expect(anyDeducted(none)).toBe(false);
    expect(pendingParts(none)).toEqual([...STOCK_PARTS]);

    const both = partTimes({ canvasConfirmedAt: EARLY, kitsConfirmedAt: LATE });
    expect(allDeducted(both)).toBe(true);
    expect(pendingParts(both)).toEqual([]);
  });

  it("clears one half without touching the other", () => {
    const both = partTimes({ canvasConfirmedAt: EARLY, kitsConfirmedAt: LATE });
    const after = withoutPart(both, "kits");
    expect(after).toEqual({ canvas: EARLY, kits: null });
    // and leaves the original alone
    expect(both.kits).toBe(LATE);
  });
});

describe("what state the event is in", () => {
  const past = { startsAt: new Date("2026-11-03T00:00:00Z"), now: new Date("2026-12-07T00:00:00Z") };
  const future = { startsAt: new Date("2026-12-14T00:00:00Z"), now: new Date("2026-12-07T00:00:00Z") };

  it("counts one half as confirmed", () => {
    // Everything that keys off "confirmed" — a void after the fact, a late
    // signup, an override that moved — is about stock that has already left
    // the shelf. A canvas deducted without its kit has already left.
    const p = partTimes({ canvasConfirmedAt: EARLY, kitsConfirmedAt: null });
    expect(stateFor(p, future)).toBe("confirmed");
    expect(stateFor(p, past)).toBe("confirmed");
  });

  it("falls back to open or historical once both halves are put back", () => {
    const none = partTimes({ canvasConfirmedAt: null, kitsConfirmedAt: null });
    expect(stateFor(none, future)).toBe("open");
    // An event that has already happened re-arms the double-count warning.
    expect(stateFor(none, past)).toBe("historical");
  });

  it("stays confirmed while the other half is still out", () => {
    const p = partTimes({ canvasConfirmedAt: null, kitsConfirmedAt: LATE });
    expect(stateFor(p, past)).toBe("confirmed");
  });
});

describe("when stock first moved", () => {
  it("takes the earlier of the two, whichever half it was", () => {
    expect(firstDeductedAt({ canvas: LATE, kits: EARLY })).toBe(EARLY);
    expect(firstDeductedAt({ canvas: EARLY, kits: LATE })).toBe(EARLY);
  });

  it("takes the only one when there is only one", () => {
    expect(firstDeductedAt({ canvas: null, kits: LATE })).toBe(LATE);
    expect(firstDeductedAt({ canvas: EARLY, kits: null })).toBe(EARLY);
  });

  it("is null when nothing has moved", () => {
    expect(firstDeductedAt({ canvas: null, kits: null })).toBeNull();
  });
});

describe("naming a half", () => {
  it("counts canvases and kits correctly", () => {
    expect(partNoun("canvas", 1)).toBe("canvas");
    expect(partNoun("canvas", 2)).toBe("canvases");
    expect(partNoun("canvas", 0)).toBe("canvases");
    expect(partNoun("kits", 1)).toBe("kit");
    expect(partNoun("kits", 3)).toBe("kits");
  });
});

describe("which half a row is", () => {
  const row = (canvasRequested: number, kitsRequested: number) => ({ canvasRequested, kitsRequested });

  it("reads it off what the row asked for", () => {
    expect(rowIsPart(row(1, 0), "canvas")).toBe(true);
    expect(rowIsPart(row(1, 0), "kits")).toBe(false);
    expect(rowIsPart(row(0, 1), "kits")).toBe(true);
    expect(rowIsPart(row(0, 1), "canvas")).toBe(false);
  });

  it("still counts a row that ran out and deducted nothing", () => {
    // `requested`, never `deducted`: a row that came up short is still a
    // record that this half was handled for that ticket. Reading `deducted`
    // would report it as missing and offer to deduct it a second time.
    expect(rowIsPart(row(1, 0), "canvas")).toBe(true);
  });
});
