/**
 * How the attendee list on an event page is ordered.
 *
 * Alphabetical is the default because the list is read at the door: someone
 * says a name and you find it. Signup order answers a different question —
 * who booked first, and who came in late — which matters when an event fills
 * up or when a canvas choice has to be honoured in the order it was made.
 *
 * Pure and tested so the two orders can't drift from what the page claims it
 * is showing. The API still returns the list alphabetically, so the default
 * needs no client sort to be correct; sorting both ways here anyway means the
 * toggle keeps its meaning if that `orderBy` is ever changed.
 */

export type AttendeeOrder = "name" | "signup";

export interface SortableAttendee {
  ttTicketId: string;
  attendeeName: string | null;
  /** Ticket Tailor's own creation time for the ticket — when they signed up. */
  signedUpAt: string | null;
}

/**
 * Nameless tickets sort last in both orders, matching Postgres' NULLS LAST on
 * the ascending name sort the API uses — so switching to signup order and back
 * lands on the same list rather than moving "(no name)" to the top.
 */
function byName(a: SortableAttendee, b: SortableAttendee): number {
  const an = a.attendeeName?.trim() ?? "";
  const bn = b.attendeeName?.trim() ?? "";
  if (!an !== !bn) return an ? -1 : 1;
  const c = an.localeCompare(bn, undefined, { sensitivity: "base" });
  return c !== 0 ? c : a.ttTicketId.localeCompare(b.ttTicketId);
}

/**
 * Oldest signup first.
 *
 * Every ticket in one order shares a single timestamp — a four-ticket signup is
 * four tickets stamped to the same second — so a tie-break is not an edge case
 * but the normal shape of the data. Without one the order of a group of friends
 * would be whatever the array happened to hold, and would shuffle on re-render.
 *
 * A missing timestamp sorts last rather than to 1970: an unknown signup time is
 * not an early one, and every live ticket has one.
 */
function bySignup(a: SortableAttendee, b: SortableAttendee): number {
  const at = a.signedUpAt ? Date.parse(a.signedUpAt) : NaN;
  const bt = b.signedUpAt ? Date.parse(b.signedUpAt) : NaN;
  const aBad = Number.isNaN(at);
  const bBad = Number.isNaN(bt);
  if (aBad !== bBad) return aBad ? 1 : -1;
  if (!aBad && at !== bt) return at - bt;
  return byName(a, b);
}

/** Does not mutate the array it is given. */
export function sortAttendees<T extends SortableAttendee>(attendees: T[], order: AttendeeOrder): T[] {
  return [...attendees].sort(order === "signup" ? bySignup : byName);
}
