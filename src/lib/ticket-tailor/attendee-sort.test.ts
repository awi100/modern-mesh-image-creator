import { describe, it, expect } from "vitest";
import {
  ATTENDEE_SORT_LABELS,
  attendeeSortField,
  flipAttendeeSort,
  sortAttendees,
  type AttendeeSort,
  type SortableAttendee,
} from "./attendee-sort";

const a = (
  ttTicketId: string,
  attendeeName: string | null,
  signedUpAt: string | null,
): SortableAttendee => ({ ttTicketId, attendeeName, signedUpAt });

const ALL: AttendeeSort[] = ["name-asc", "name-desc", "signup-asc", "signup-desc"];

describe("sort keys", () => {
  it("knows which field each key sorts on", () => {
    expect(attendeeSortField("name-asc")).toBe("name");
    expect(attendeeSortField("name-desc")).toBe("name");
    expect(attendeeSortField("signup-asc")).toBe("signup");
    expect(attendeeSortField("signup-desc")).toBe("signup");
  });

  it("flips direction without changing field, and flips back", () => {
    for (const s of ALL) {
      const f = flipAttendeeSort(s);
      expect(f).not.toBe(s);
      expect(attendeeSortField(f)).toBe(attendeeSortField(s));
      expect(flipAttendeeSort(f)).toBe(s);
    }
  });

  it("labels every key, so a button cannot be unlabelled", () => {
    for (const s of ALL) expect(ATTENDEE_SORT_LABELS[s]).toBeTruthy();
    expect(new Set(Object.values(ATTENDEE_SORT_LABELS)).size).toBe(ALL.length);
  });
});

describe("name order", () => {
  const list = [a("t1", "becky", null), a("t2", "Alice", null), a("t3", "Carol", null)];

  it("sorts A-Z, ignoring case", () => {
    expect(sortAttendees(list, "name-asc").map((x) => x.attendeeName)).toEqual(["Alice", "becky", "Carol"]);
  });

  it("sorts Z-A", () => {
    expect(sortAttendees(list, "name-desc").map((x) => x.attendeeName)).toEqual(["Carol", "becky", "Alice"]);
  });

  it("keeps nameless tickets last in BOTH directions", () => {
    // Reversing the whole comparator would float "(no name)" to the top of the
    // Z-A list, where it reads as the most important row on the page.
    const withBlanks = [a("t1", null, null), a("t2", "Zoe", null), a("t3", "   ", null), a("t4", "Amy", null)];
    expect(sortAttendees(withBlanks, "name-asc").map((x) => x.ttTicketId)).toEqual(["t4", "t2", "t1", "t3"]);
    expect(sortAttendees(withBlanks, "name-desc").map((x) => x.ttTicketId)).toEqual(["t2", "t4", "t1", "t3"]);
  });

  it("breaks a shared name on the ticket id, ascending in both directions", () => {
    const same = [a("t9", "Sam Lee", null), a("t2", "Sam Lee", null)];
    expect(sortAttendees(same, "name-asc").map((x) => x.ttTicketId)).toEqual(["t2", "t9"]);
    expect(sortAttendees(same, "name-desc").map((x) => x.ttTicketId)).toEqual(["t2", "t9"]);
  });
});

describe("signup order", () => {
  const list = [
    a("t1", "Carol", "2026-11-03T10:00:00.000Z"),
    a("t2", "Alice", "2026-11-01T10:00:00.000Z"),
    a("t3", "Becky", "2026-11-02T10:00:00.000Z"),
  ];

  it("runs first to last", () => {
    expect(sortAttendees(list, "signup-asc").map((x) => x.attendeeName)).toEqual(["Alice", "Becky", "Carol"]);
  });

  it("runs last to first", () => {
    expect(sortAttendees(list, "signup-desc").map((x) => x.attendeeName)).toEqual(["Carol", "Becky", "Alice"]);
  });

  it("orders one multi-ticket signup A-Z in both directions", () => {
    // Every ticket in an order carries the SAME timestamp, so this is the
    // normal case. Holding the tie-break ascending means a group of friends
    // reads the same way whichever end the list starts from.
    const same = "2026-11-01T23:02:44.000Z";
    const party = [a("t3", "Melissa Sidote", same), a("t1", "Dana Fox", same), a("t2", "Anna Best", same)];
    const expected = ["Anna Best", "Dana Fox", "Melissa Sidote"];
    expect(sortAttendees(party, "signup-asc").map((x) => x.attendeeName)).toEqual(expected);
    expect(sortAttendees(party, "signup-desc").map((x) => x.attendeeName)).toEqual(expected);
  });

  it("puts a missing or unparseable timestamp last both ways, never as 1970", () => {
    const messy = [
      a("t1", "Nolan", null),
      a("t2", "Early", "2026-11-01T10:00:00.000Z"),
      a("t3", "Junk", "not a date"),
      a("t4", "Late", "2026-12-01T10:00:00.000Z"),
    ];
    expect(sortAttendees(messy, "signup-asc").map((x) => x.attendeeName)).toEqual(["Early", "Late", "Junk", "Nolan"]);
    expect(sortAttendees(messy, "signup-desc").map((x) => x.attendeeName)).toEqual(["Late", "Early", "Junk", "Nolan"]);
  });
});

describe("all four together", () => {
  const list = [
    a("t1", "Carol", "2026-11-03T10:00:00.000Z"),
    a("t2", "Alice", "2026-11-05T10:00:00.000Z"),
    a("t3", "Becky", "2026-11-01T10:00:00.000Z"),
  ];

  it("does not mutate the array it was given", () => {
    for (const s of ALL) sortAttendees(list, s);
    expect(list.map((x) => x.ttTicketId)).toEqual(["t1", "t2", "t3"]);
  });

  it("keeps every ticket in every order", () => {
    for (const s of ALL) {
      expect(sortAttendees(list, s)).toHaveLength(list.length);
      expect(new Set(sortAttendees(list, s).map((x) => x.ttTicketId)).size).toBe(list.length);
    }
  });

  it("gives four genuinely different lists", () => {
    const seen = ALL.map((s) => sortAttendees(list, s).map((x) => x.attendeeName).join(","));
    expect(new Set(seen).size).toBe(4);
  });

  it("returns to the same list when flipped twice, from any starting order", () => {
    for (const s of ALL) {
      const once = sortAttendees(list, s);
      const twice = sortAttendees(sortAttendees(once, flipAttendeeSort(s)), s);
      expect(twice.map((x) => x.ttTicketId)).toEqual(once.map((x) => x.ttTicketId));
    }
  });
});
