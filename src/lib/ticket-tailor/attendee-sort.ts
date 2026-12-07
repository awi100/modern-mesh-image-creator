/**
 * How the attendee list on an event page is ordered.
 *
 * Two questions, each askable from either end:
 *
 *   name   — the list is read at the door: someone says a name, you find it.
 *   signup — who booked first, and who came in late. Z-A and last-first are
 *            not novelty: a late-signup problem lives at the bottom of a
 *            first-to-last list of 53, and scrolling to it every time is how
 *            you miss it.
 *
 * Pure and tested so the four orders can't drift from what the page claims it
 * is showing. The API still returns the list name-ascending, so the default
 * needs no client sort to be correct; sorting all four ways here anyway means
 * the toggle keeps its meaning if that `orderBy` is ever changed.
 */

export type AttendeeSortField = "name" | "signup";
export type AttendeeSort = "name-asc" | "name-desc" | "signup-asc" | "signup-desc";

export const DEFAULT_ATTENDEE_SORT: AttendeeSort = "name-asc";

/**
 * Button labels, here rather than in the page so a label can never describe
 * the opposite of what the comparator does.
 */
export const ATTENDEE_SORT_LABELS: Record<AttendeeSort, string> = {
  "name-asc": "A-Z",
  "name-desc": "Z-A",
  "signup-asc": "First to sign up",
  "signup-desc": "Last to sign up",
};

export function attendeeSortField(sort: AttendeeSort): AttendeeSortField {
  return sort.startsWith("signup") ? "signup" : "name";
}

/** The other end of the same question. */
export function flipAttendeeSort(sort: AttendeeSort): AttendeeSort {
  return (sort.endsWith("-asc")
    ? sort.replace("-asc", "-desc")
    : sort.replace("-desc", "-asc")) as AttendeeSort;
}

export interface SortableAttendee {
  ttTicketId: string;
  attendeeName: string | null;
  /** Ticket Tailor's own creation time for the ticket — when they signed up. */
  signedUpAt: string | null;
}

const nameOf = (a: SortableAttendee) => a.attendeeName?.trim() ?? "";

/** null for missing AND unparseable, so neither can be compared as a number. */
function signupOf(a: SortableAttendee): number | null {
  if (!a.signedUpAt) return null;
  const t = Date.parse(a.signedUpAt);
  return Number.isNaN(t) ? null : t;
}

/**
 * The tie-break, and it is always ascending by name.
 *
 * Every ticket in one order shares a single timestamp — a four-ticket signup is
 * four tickets stamped to the same second — so in signup order this is not an
 * edge case but the normal shape of the data. Holding it fixed in both
 * directions means a group of friends reads A-Z whichever way the list runs,
 * and never reshuffles on re-render.
 */
function tieBreak(a: SortableAttendee, b: SortableAttendee): number {
  const an = nameOf(a);
  const bn = nameOf(b);
  const c = an.localeCompare(bn, undefined, { sensitivity: "base" });
  return c !== 0 ? c : a.ttTicketId.localeCompare(b.ttTicketId);
}

/**
 * Compare on one key, with the blank/unknown rows pinned to the BOTTOM in both
 * directions.
 *
 * Reversing the whole comparator would float "(no name)" and unknown signup
 * times to the top of the reversed list, which reads as the most important
 * thing on the page. An absent name is not a name late in the alphabet and an
 * unknown signup time is not a late signup — neither belongs at either end on
 * merit, so both stay out of the way.
 */
function compare(
  a: SortableAttendee,
  b: SortableAttendee,
  sort: AttendeeSort,
): number {
  const desc = sort.endsWith("-desc");

  if (attendeeSortField(sort) === "signup") {
    const at = signupOf(a);
    const bt = signupOf(b);
    if ((at === null) !== (bt === null)) return at === null ? 1 : -1;
    if (at !== null && bt !== null && at !== bt) return desc ? bt - at : at - bt;
    return tieBreak(a, b);
  }

  const an = nameOf(a);
  const bn = nameOf(b);
  if (!an !== !bn) return an ? -1 : 1;
  const c = an.localeCompare(bn, undefined, { sensitivity: "base" });
  if (c !== 0) return desc ? -c : c;
  return a.ttTicketId.localeCompare(b.ttTicketId);
}

/** Does not mutate the array it is given. */
export function sortAttendees<T extends SortableAttendee>(attendees: T[], sort: AttendeeSort): T[] {
  return [...attendees].sort((a, b) => compare(a, b, sort));
}
