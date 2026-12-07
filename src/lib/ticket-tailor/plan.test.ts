import { describe, it, expect } from "vitest";
import { buildDeductionPlan, posOverlap, eventDiscrepancies,
  type PlanTicket, type DeductionRowLike } from "./plan";
import type { PartTimes } from "./parts";

const t = (over: Partial<PlanTicket> & { ttTicketId: string }): PlanTicket => ({
  attendeeName: "Alex Doe", canvasAnswer: "Fenway Frank", designId: "d_fenway",
  designName: "Fenway Frank", needsKit: true, status: "mapped", ...over,
});

describe("building a deduction plan", () => {
  it("takes one canvas and one kit per ticket", () => {
    const p = buildDeductionPlan([t({ ttTicketId: "it_1" }), t({ ttTicketId: "it_2" })], { deductKits: true });
    expect(p.totalCanvas).toBe(2);
    expect(p.totalKits).toBe(2);
    expect(p.totals).toEqual([
      { designId: "d_fenway", designName: "Fenway Frank", tickets: 2, canvas: 2, kits: 2 },
    ]);
  });

  it("takes canvas only when kits are turned off", () => {
    const p = buildDeductionPlan([t({ ttTicketId: "it_1" })], { deductKits: false });
    expect(p.totalCanvas).toBe(1);
    expect(p.totalKits).toBe(0);
  });

  it("respects a mapping that says this answer needs no kit", () => {
    const p = buildDeductionPlan([t({ ttTicketId: "it_1", needsKit: false })], { deductKits: true });
    expect(p.totalCanvas).toBe(1);
    expect(p.totalKits).toBe(0);
  });

  it("handles a two-ticket order with two different picks", () => {
    const p = buildDeductionPlan([
      t({ ttTicketId: "it_1", designId: "d_fenway", designName: "Fenway Frank" }),
      t({ ttTicketId: "it_2", designId: "d_citgo", designName: "Citgo Sign", canvasAnswer: "Citgo Sign" }),
    ], { deductKits: true });
    expect(p.totals.map((x) => x.designId).sort()).toEqual(["d_citgo", "d_fenway"]);
    expect(p.totalCanvas).toBe(2);
  });

  it("leaves out a voided ticket and one on a cancelled order", () => {
    const p = buildDeductionPlan([
      t({ ttTicketId: "it_1" }),
      t({ ttTicketId: "it_2", voided: true }),
      t({ ttTicketId: "it_3", orderCancelled: true }),
    ], { deductKits: true });
    expect(p.totalCanvas).toBe(1);
    expect(p.excluded.map((x) => x.ttTicketId)).toEqual(["it_2", "it_3"]);
  });

  it("lists unmapped and no-answer tickets instead of dropping them", () => {
    const p = buildDeductionPlan([
      t({ ttTicketId: "it_1" }),
      t({ ttTicketId: "it_2", status: "unmapped", designId: null, canvasAnswer: "Mystery" }),
      t({ ttTicketId: "it_3", status: "no_answer", designId: null, canvasAnswer: null }),
      t({ ttTicketId: "it_4", status: "ignored", designId: null, canvasAnswer: "Gift Card" }),
    ], { deductKits: true });
    expect(p.totalCanvas).toBe(1);
    expect(p.unmapped.map((x) => x.ttTicketId)).toEqual(["it_2"]);
    expect(p.noAnswer.map((x) => x.ttTicketId)).toEqual(["it_3"]);
    expect(p.ignored.map((x) => x.ttTicketId)).toEqual(["it_4"]);
  });

  it("moves a skipped design out of the totals but keeps it on the record", () => {
    const p = buildDeductionPlan([
      t({ ttTicketId: "it_1", designId: "d_fenway", designName: "Fenway Frank" }),
      t({ ttTicketId: "it_2", designId: "d_citgo", designName: "Citgo Sign" }),
    ], { deductKits: true, skipDesignIds: ["d_citgo"] });
    expect(p.totalCanvas).toBe(1);
    expect(p.totals.map((x) => x.designId)).toEqual(["d_fenway"]);
    expect(p.skipped).toEqual([
      { designId: "d_citgo", designName: "Citgo Sign", tickets: 1, canvas: 1, kits: 1 },
    ]);
  });

  it("collects masked tickets separately, even though they are also unmapped", () => {
    const p = buildDeductionPlan([
      t({ ttTicketId: "it_1", status: "unmapped", designId: null, canvasAnswer: "****", masked: true }),
    ], { deductKits: true });
    expect(p.masked).toHaveLength(1);
    expect(p.unmapped).toHaveLength(1);
    expect(p.totalCanvas).toBe(0);
  });

  it("is empty for no tickets", () => {
    const p = buildDeductionPlan([], { deductKits: true });
    expect(p).toMatchObject({ totalCanvas: 0, totalKits: 0, lines: [], totals: [] });
  });

  it("sorts totals by canvas count, biggest first", () => {
    const p = buildDeductionPlan([
      t({ ttTicketId: "a", designId: "d_small", designName: "Small" }),
      t({ ttTicketId: "b", designId: "d_big", designName: "Big" }),
      t({ ttTicketId: "c", designId: "d_big", designName: "Big" }),
    ], { deductKits: true });
    expect(p.totals.map((x) => x.designId)).toEqual(["d_big", "d_small"]);
  });
});

describe("POS overlap", () => {
  const totals = [
    { designId: "d_fenway", designName: "Fenway Frank", tickets: 6, canvas: 6, kits: 6 },
    { designId: "d_citgo", designName: "Citgo Sign", tickets: 3, canvas: 3, kits: 3 },
    { designId: "d_crab", designName: "Crab", tickets: 1, canvas: 1, kits: 1 },
  ];

  it("reports only designs POS also sold that day", () => {
    const pos = new Map([
      ["d_fenway", { designId: "d_fenway", units: 6, kits: 3 }],
      ["d_crab", { designId: "d_crab", units: 0, kits: 0 }],
    ]);
    expect(posOverlap(totals, pos)).toEqual([
      { designId: "d_fenway", designName: "Fenway Frank", tickets: 6, posUnits: 6, posKits: 3 },
    ]);
  });

  it("is empty when POS sold none of them", () => {
    expect(posOverlap(totals, new Map())).toEqual([]);
  });

  it("never skips anything by itself — it only reports", () => {
    const pos = new Map([["d_fenway", { designId: "d_fenway", units: 99, kits: 99 }]]);
    const rows = posOverlap(totals, pos);
    // The overlap is advisory; the plan still contains Fenway until the owners
    // tick it, because POS sales may be extra purchases rather than duplicates.
    expect(rows[0].posUnits).toBe(99);
    expect(buildDeductionPlan([t({ ttTicketId: "x" })], { deductKits: true }).totalCanvas).toBe(1);
  });
});

const NOTHING: PartTimes = { canvas: null, kits: null };
const DEDUCTED_AT = new Date("2026-12-14T18:00:00Z");

/**
 * A deduction row moves ONE half: canvases and kits are separate rows, so an
 * ordinary fully-deducted ticket has two. Helpers mirror that rather than
 * hiding it, because the checks that read them are exactly the ones that go
 * wrong when a half is assumed.
 */
const dedCanvas = (o: Partial<DeductionRowLike> & { ttTicketId: string }): DeductionRowLike => ({
  designId: "d_fenway", designName: "Fenway Frank",
  canvasRequested: 1, canvasDeducted: 1, kitsRequested: 0, kitsDeducted: 0,
  skippedForPos: false, reversedAt: null, ...o,
});
const dedKits = (o: Partial<DeductionRowLike> & { ttTicketId: string }): DeductionRowLike => ({
  designId: "d_fenway", designName: "Fenway Frank",
  canvasRequested: 0, canvasDeducted: 0, kitsRequested: 1, kitsDeducted: 1,
  skippedForPos: false, reversedAt: null, ...o,
});
const dedBoth = (o: Partial<DeductionRowLike> & { ttTicketId: string }): DeductionRowLike[] =>
  [dedCanvas(o), dedKits(o)];

const openEv = { ttEventId: "ev_1", name: "Sip & Stitch", state: "open", parts: NOTHING };
/** Both halves off the shelf — what "confirmed" used to mean on its own. */
const confirmedEv = (parts: Partial<PartTimes> = {}) => ({
  ...openEv, state: "confirmed",
  parts: { canvas: DEDUCTED_AT, kits: DEDUCTED_AT, ...parts } as PartTimes,
});

describe("discrepancies", () => {
  const ev = openEv;

  it("names unmapped answers and lists them", () => {
    const d = eventDiscrepancies({
      event: ev,
      tickets: [t({ ttTicketId: "it_1", status: "unmapped", designId: null, canvasAnswer: "Mystery Canvas" })],
      deductions: [],
    });
    const f = d.find((x) => x.kind === "unmapped_answer")!;
    expect(f.count).toBe(1);
    expect(f.message).toContain("Mystery Canvas");
  });

  it("calls out a masked answer as a key problem, not a mapping problem", () => {
    const d = eventDiscrepancies({
      event: ev,
      tickets: [t({ ttTicketId: "it_1", status: "unmapped", designId: null, masked: true, canvasAnswer: "****" })],
      deductions: [],
    });
    const f = d.find((x) => x.kind === "masked_answer")!;
    expect(f.message).toMatch(/API key/i);
    // It must not also be reported as an ordinary unmapped answer.
    expect(d.find((x) => x.kind === "unmapped_answer")).toBeUndefined();
  });

  it("reports tickets with no answer at all", () => {
    const d = eventDiscrepancies({
      event: ev,
      tickets: [t({ ttTicketId: "it_1", status: "no_answer", designId: null, canvasAnswer: null })],
      deductions: [],
    });
    expect(d.find((x) => x.kind === "no_answer")?.count).toBe(1);
  });

  it("flags a void that happened after confirmation, and does not restore it", () => {
    const d = eventDiscrepancies({
      event: { ...confirmedEv(), confirmedAt: new Date("2026-12-15") },
      tickets: [t({ ttTicketId: "it_1", voided: true, designName: "Whale Intro Kit" })],
      deductions: dedBoth({ ttTicketId: "it_1", designName: "Whale Intro Kit" }),
    });
    const f = d.find((x) => x.kind === "voided_after_confirm")!;
    expect(f.message).toContain("Whale Intro Kit");
    expect(f.message).toMatch(/gone home with someone/);
  });

  it("does not flag a void that happened before confirmation", () => {
    const d = eventDiscrepancies({
      event: ev, // still open
      tickets: [t({ ttTicketId: "it_1", voided: true })],
      deductions: [],
    });
    expect(d.find((x) => x.kind === "voided_after_confirm")).toBeUndefined();
  });

  it("flags a ticket sold after confirmation", () => {
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1" }), t({ ttTicketId: "it_2" })],
      deductions: dedBoth({ ttTicketId: "it_1" }),
    });
    const f = d.find((x) => x.kind === "new_ticket_after_confirm")!;
    expect(f.count).toBe(1);
    expect(f.ttTicketIds).toEqual(["it_2"]);
  });

  it("flags an override that moved after confirmation", () => {
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1", designId: "d_lobster", designName: "Lobster" })],
      deductions: dedBoth({ ttTicketId: "it_1", designId: "d_fenway", designName: "Fenway Frank" }),
    });
    const f = d.find((x) => x.kind === "override_changed_after_confirm")!;
    expect(f.message).toContain("Lobster");
    expect(f.message).toContain("Fenway Frank");
  });

  it("flags a clamped deduction with what it fell short by", () => {
    // One message per half, because each half is its own row: they ran out at
    // different moments and are put right separately.
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1" })],
      deductions: [
        dedCanvas({ ttTicketId: "it_1", canvasRequested: 3, canvasDeducted: 1 }),
        dedKits({ ttTicketId: "it_1", kitsRequested: 3, kitsDeducted: 2 }),
      ],
    });
    const msgs = d.filter((x) => x.kind === "clamped_deduction").map((x) => x.message);
    expect(msgs).toHaveLength(2);
    expect(msgs.join(" ")).toMatch(/2 more canvases/);
    expect(msgs.join(" ")).toMatch(/1 more kit/);
    expect(msgs.every((m) => /understated/.test(m))).toBe(true);
  });

  it("ignores a clamp on a row deliberately skipped for POS", () => {
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1" })],
      deductions: [
        dedCanvas({ ttTicketId: "it_1", skippedForPos: true, canvasDeducted: 0 }),
        dedKits({ ttTicketId: "it_1", skippedForPos: true, kitsDeducted: 0 }),
      ],
    });
    expect(d.find((x) => x.kind === "clamped_deduction")).toBeUndefined();
  });

  it("ignores a reversed deduction entirely", () => {
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1", voided: true })],
      deductions: dedBoth({ ttTicketId: "it_1", reversedAt: new Date() }),
    });
    expect(d.find((x) => x.kind === "voided_after_confirm")).toBeUndefined();
  });

  it("flags a PosEvent day already classified as something else", () => {
    const d = eventDiscrepancies({
      event: ev, tickets: [], deductions: [],
      posEvent: { day: "2026-12-14", kind: "market", name: "Holiday Market" },
    });
    const f = d.find((x) => x.kind === "pos_event_kind_conflict")!;
    expect(f.message).toContain("market");
    expect(f.message).toMatch(/packing list/);
  });

  it("says nothing when the PosEvent day is already a sip-and-stitch", () => {
    const d = eventDiscrepancies({
      event: ev, tickets: [], deductions: [],
      posEvent: { day: "2026-12-14", kind: "sip_and_stitch", name: "Sip & Stitch" },
    });
    expect(d.find((x) => x.kind === "pos_event_kind_conflict")).toBeUndefined();
  });

  it("warns that a historical event with tickets would double-count", () => {
    const d = eventDiscrepancies({
      event: { ...ev, state: "historical" },
      tickets: [t({ ttTicketId: "it_1" })],
      deductions: [],
    });
    const f = d.find((x) => x.kind === "historical_unconfirmed")!;
    expect(f.message).toMatch(/count them twice/);
  });

  it("drops the historical warning once it has been unlocked", () => {
    const d = eventDiscrepancies({
      event: { ...ev, state: "historical", allowHistoricalConfirm: true },
      tickets: [t({ ttTicketId: "it_1" })],
      deductions: [],
    });
    expect(d.find((x) => x.kind === "historical_unconfirmed")).toBeUndefined();
  });

  it("says nothing about kits while only the canvases have been deducted", () => {
    // The trap this whole split walks into: on a canvas-only confirmation
    // EVERY ticket is missing its kit row, so a per-ticket check reports the
    // entire event as un-deducted late signups.
    const d = eventDiscrepancies({
      event: confirmedEv({ kits: null }),
      tickets: [t({ ttTicketId: "it_1" }), t({ ttTicketId: "it_2" })],
      deductions: [dedCanvas({ ttTicketId: "it_1" }), dedCanvas({ ttTicketId: "it_2" })],
    });
    expect(d).toEqual([]);
  });

  it("says nothing about canvases while only the kits have been deducted", () => {
    const d = eventDiscrepancies({
      event: confirmedEv({ canvas: null }),
      tickets: [t({ ttTicketId: "it_1" })],
      deductions: [dedKits({ ttTicketId: "it_1" })],
    });
    expect(d).toEqual([]);
  });

  it("flags a ticket that got its canvas but not its kit once both halves are out", () => {
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1" })],
      deductions: [dedCanvas({ ttTicketId: "it_1" })],
    });
    const f = d.find((x) => x.kind === "new_ticket_after_confirm")!;
    expect(f.ttTicketIds).toEqual(["it_1"]);
    expect(f.message).toMatch(/missing kits/);
    // Its canvas IS deducted — saying "stock" would send someone looking for
    // a canvas that is already pulled.
    expect(f.message).not.toMatch(/missing stock/);
  });

  it("names both halves when one ticket is short of each", () => {
    // A real late signup needs everything while everyone else is only waiting
    // on a bag. The message has to cover the union, not whichever came first.
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1" }), t({ ttTicketId: "it_2" })],
      deductions: [dedCanvas({ ttTicketId: "it_1" })],
    });
    const f = d.find((x) => x.kind === "new_ticket_after_confirm")!;
    expect(f.ttTicketIds).toEqual(["it_1", "it_2"]);
    expect(f.message).toMatch(/missing stock/);
  });

  it("does not ask for a kit for a ticket that never needed one", () => {
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1", needsKit: false })],
      deductions: [dedCanvas({ ttTicketId: "it_1" })],
    });
    expect(d).toEqual([]);
  });

  it("still catches a genuine late signup on a canvas-only event", () => {
    const d = eventDiscrepancies({
      event: confirmedEv({ kits: null }),
      tickets: [t({ ttTicketId: "it_1" }), t({ ttTicketId: "it_2" })],
      deductions: [dedCanvas({ ttTicketId: "it_1" })],
    });
    const f = d.find((x) => x.kind === "new_ticket_after_confirm")!;
    expect(f.ttTicketIds).toEqual(["it_2"]);
  });

  it("raises nothing at all while neither half has been deducted", () => {
    // "confirmed" is not read off `state` any more; an event whose halves were
    // both put back must stop reporting voids and late signups.
    const d = eventDiscrepancies({
      event: { ...openEv, state: "confirmed" },
      tickets: [t({ ttTicketId: "it_1", voided: true }), t({ ttTicketId: "it_2" })],
      deductions: [],
    });
    expect(d.find((x) => x.kind === "voided_after_confirm")).toBeUndefined();
    expect(d.find((x) => x.kind === "new_ticket_after_confirm")).toBeUndefined();
  });

  it("flags a void once either half has gone, not only when both have", () => {
    const d = eventDiscrepancies({
      event: confirmedEv({ kits: null }),
      tickets: [t({ ttTicketId: "it_1", voided: true, designName: "Whale Intro Kit" })],
      deductions: [dedCanvas({ ttTicketId: "it_1", designName: "Whale Intro Kit" })],
    });
    const f = d.find((x) => x.kind === "voided_after_confirm")!;
    expect(f.message).toContain("Whale Intro Kit");
    // One canvas, no kits — the message must not claim a bag went out too.
    expect(f.message).toMatch(/1 canvas/);
    expect(f.message).not.toMatch(/kit[s ]/);
  });

  it("adds both halves of a ticket together when reporting a void", () => {
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1", voided: true })],
      deductions: dedBoth({ ttTicketId: "it_1" }),
    });
    const f = d.find((x) => x.kind === "voided_after_confirm")!;
    expect(f.message).toMatch(/1 canvas/);
    expect(f.message).toMatch(/1 kit/);
  });

  it("finds nothing wrong with a clean confirmed event", () => {
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1" })],
      deductions: dedBoth({ ttTicketId: "it_1" }),
      posEvent: { day: "2026-12-14", kind: "sip_and_stitch", name: "Sip & Stitch" },
    });
    expect(d).toEqual([]);
  });
});

describe("deliberately excluded tickets", () => {
  const ev = openEv;

  it("leaves an excluded ticket out of the plan", () => {
    const p = buildDeductionPlan([
      t({ ttTicketId: "it_1" }),
      t({ ttTicketId: "it_2", manuallyExcluded: true }),
    ], { deductKits: true });
    expect(p.totalCanvas).toBe(1);
    expect(p.excluded.map((x) => x.ttTicketId)).toEqual(["it_2"]);
  });

  it("stops reporting an excluded no-answer ticket", () => {
    // The Publico case: the canvas question was briefly not required, so 20
    // tickets have no answer and never will. Once left out, the event should
    // stop asking.
    const unanswered = (id: string, excluded: boolean) =>
      t({ ttTicketId: id, status: "no_answer", designId: null, canvasAnswer: null, manuallyExcluded: excluded });

    const before = eventDiscrepancies({ event: ev, tickets: [unanswered("it_1", false)], deductions: [] });
    expect(before.find((x) => x.kind === "no_answer")?.count).toBe(1);

    const after = eventDiscrepancies({ event: ev, tickets: [unanswered("it_1", true)], deductions: [] });
    expect(after).toEqual([]);
  });

  it("stops reporting an excluded unmapped ticket too", () => {
    const d = eventDiscrepancies({
      event: ev,
      tickets: [t({ ttTicketId: "it_1", status: "unmapped", designId: null, canvasAnswer: "???", manuallyExcluded: true })],
      deductions: [],
    });
    expect(d).toEqual([]);
  });

  it("still flags an excluded ticket that had already been deducted", () => {
    // Excluding after the stock moved is not the same as it never counting —
    // somebody has to decide whether to put it back.
    const d = eventDiscrepancies({
      event: confirmedEv(),
      tickets: [t({ ttTicketId: "it_1", manuallyExcluded: true, designName: "Fenway Frank" })],
      deductions: dedBoth({ ttTicketId: "it_1", designId: "d_fenway", designName: "Fenway Frank" }),
    });
    const f = d.find((x) => x.kind === "voided_after_confirm")!;
    expect(f.message).toMatch(/left out/);
    expect(f.message).toContain("Fenway Frank");
  });

  it("does not let an exclusion hide a masked answer", () => {
    // Masking is a key-permission failure. Excluding the ticket is a reasonable
    // response, but it must not be the way the warning disappears while other
    // tickets are still affected.
    const d = eventDiscrepancies({
      event: ev,
      tickets: [
        t({ ttTicketId: "it_1", status: "unmapped", designId: null, masked: true, canvasAnswer: "****", manuallyExcluded: true }),
        t({ ttTicketId: "it_2", status: "unmapped", designId: null, masked: true, canvasAnswer: "****" }),
      ],
      deductions: [],
    });
    expect(d.find((x) => x.kind === "masked_answer")?.count).toBe(1);
  });
});
