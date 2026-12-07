import { describe, it, expect } from "vitest";
import { sortAttendees, type SortableAttendee } from "./attendee-sort";

const a = (
  ttTicketId: string,
  attendeeName: string | null,
  signedUpAt: string | null,
): SortableAttendee => ({ ttTicketId, attendeeName, signedUpAt });

describe("name order", () => {
  it("sorts alphabetically, ignoring case", () => {
    const r = sortAttendees([a("t1", "becky", null), a("t2", "Alice", null), a("t3", "Carol", null)], "name");
    expect(r.map((x) => x.attendeeName)).toEqual(["Alice", "becky", "Carol"]);
  });

  it("puts nameless tickets last, as the API's NULLS LAST does", () => {
    const r = sortAttendees([a("t1", null, null), a("t2", "Zoe", null), a("t3", "   ", null)], "name");
    expect(r.map((x) => x.ttTicketId)).toEqual(["t2", "t1", "t3"]);
  });

  it("breaks a shared name on the ticket id, so the list cannot shuffle", () => {
    const r = sortAttendees([a("t9", "Sam Lee", null), a("t2", "Sam Lee", null)], "name");
    expect(r.map((x) => x.ttTicketId)).toEqual(["t2", "t9"]);
  });
});

describe("signup order", () => {
  it("puts the earliest signup first", () => {
    const r = sortAttendees([
      a("t1", "Carol", "2026-11-03T10:00:00.000Z"),
      a("t2", "Alice", "2026-11-01T10:00:00.000Z"),
      a("t3", "Becky", "2026-11-02T10:00:00.000Z"),
    ], "signup");
    expect(r.map((x) => x.attendeeName)).toEqual(["Alice", "Becky", "Carol"]);
  });

  it("orders one multi-ticket signup by name, not by array position", () => {
    // Every ticket in an order carries the SAME timestamp — a four-ticket
    // signup is four tickets stamped to the same second — so this is the
    // normal case, not an edge case.
    const same = "2026-11-01T23:02:44.000Z";
    const r = sortAttendees([
      a("t3", "Melissa Sidote", same),
      a("t1", "Dana Fox", same),
      a("t2", "Anna Best", same),
    ], "signup");
    expect(r.map((x) => x.attendeeName)).toEqual(["Anna Best", "Dana Fox", "Melissa Sidote"]);
  });

  it("sorts a missing or unparseable timestamp last, never as 1970", () => {
    const r = sortAttendees([
      a("t1", "Nolan", null),
      a("t2", "Early", "2026-11-01T10:00:00.000Z"),
      a("t3", "Junk", "not a date"),
      a("t4", "Late", "2026-12-01T10:00:00.000Z"),
    ], "signup");
    expect(r.map((x) => x.attendeeName)).toEqual(["Early", "Late", "Junk", "Nolan"]);
  });
});

describe("both orders", () => {
  const list = [
    a("t1", "Carol", "2026-11-03T10:00:00.000Z"),
    a("t2", "Alice", "2026-11-05T10:00:00.000Z"),
    a("t3", "Becky", "2026-11-01T10:00:00.000Z"),
  ];

  it("does not mutate the array it was given", () => {
    sortAttendees(list, "signup");
    expect(list.map((x) => x.ttTicketId)).toEqual(["t1", "t2", "t3"]);
  });

  it("returns to the same list when toggled back, including after a round trip", () => {
    const byName = sortAttendees(list, "name").map((x) => x.ttTicketId);
    const there = sortAttendees(list, "signup");
    expect(sortAttendees(there, "name").map((x) => x.ttTicketId)).toEqual(byName);
  });

  it("genuinely differs — the two orders are not the same list", () => {
    expect(sortAttendees(list, "signup").map((x) => x.attendeeName)).toEqual(["Becky", "Carol", "Alice"]);
    expect(sortAttendees(list, "name").map((x) => x.attendeeName)).toEqual(["Alice", "Becky", "Carol"]);
  });
});
