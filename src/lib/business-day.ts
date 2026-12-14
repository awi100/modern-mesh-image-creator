/**
 * What day it is, where the business is.
 *
 * Every date this app reasons about is a Boston date: a sale, a market, a
 * count, a tax year. The machine it runs on is not in Boston — the production
 * server keeps UTC — so "today" and "the end of the 31st" have to be asked of
 * America/New_York explicitly instead of taken from the host clock.
 *
 * This is not theoretical. `parseAsOf` used to build 23:59:59.999 in the
 * HOST's local time, which on a UTC server is 18:59:59 Eastern. The 68
 * loose-thread opening layers written at about 19:00 Eastern on 13 Dec 2026
 * landed on 14 Dec UTC, fell outside `asOf=2026-12-13`, and the thread column
 * read $0 — the total came back $3,088.75 light with nothing on the page
 * saying so. A cutoff five hours early silently drops an evening's work, and
 * on a year-end count the 31st is the one day that cannot be lost.
 *
 * The reverse mistake is here too: a Date is turned back into a date string by
 * `businessDayOf`, never `toISOString().slice(0, 10)`, which would label the
 * end of 31 Dec Eastern as "2027-01-01" — the right instant under the wrong
 * year.
 *
 * Pure, dependency-free and client-safe on purpose. The date picker in the
 * page and the cutoff in the API have to agree on what day it is, and the
 * cheapest way to guarantee that is for both to call the same function. When
 * they disagreed, React reported it as a hydration error (#418) rather than as
 * a wrong date, because the server rendered one day into the input and the
 * browser rendered another.
 */

export const BUSINESS_ZONE = "America/New_York";

const FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_ZONE,
  hour12: false,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** What the business's wall clock reads at a given instant. */
function wallClock(instant: Date): Wall {
  const got: Record<string, number> = {};
  for (const part of FORMAT.formatToParts(instant)) {
    if (part.type !== "literal") got[part.type] = Number(part.value);
  }
  return {
    year: got.year,
    month: got.month,
    day: got.day,
    // Some ICU builds render midnight as hour 24 under hour12: false.
    hour: got.hour % 24,
    minute: got.minute,
    second: got.second,
  };
}

/** How far ahead of UTC the business is at a given instant, in minutes. */
function offsetMinutes(instant: Date): number {
  const w = wallClock(instant);
  const asIfUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  // formatToParts has no milliseconds, so compare whole seconds.
  const whole = Math.floor(instant.getTime() / 1000) * 1000;
  return (asIfUtc - whole) / 60_000;
}

/**
 * The instant at which the business's wall clock reads this local time.
 *
 * The offset depends on the instant and the instant depends on the offset, so
 * this guesses once and corrects. Only an hour either side of a daylight-saving
 * change can land the first guess in the wrong offset, and the second pass
 * settles it.
 */
export function businessInstant(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const first = offsetMinutes(new Date(wall));
  const guess = new Date(wall - first * 60_000);
  const second2 = offsetMinutes(guess);
  return second2 === first ? guess : new Date(wall - second2 * 60_000);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The business's calendar date at a given instant, as YYYY-MM-DD. */
export function businessDayOf(instant: Date): string {
  const w = wallClock(instant);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
}

/** Today's date where the business is, as YYYY-MM-DD. */
export function businessToday(now: Date = new Date()): string {
  return businessDayOf(now);
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Midnight at the start of a YYYY-MM-DD, in the business's timezone. */
export function startOfBusinessDay(ymd: string): Date | null {
  const m = YMD.exec(ymd.trim());
  if (!m) return null;
  const d = businessInstant(Number(m[1]), Number(m[2]), Number(m[3]), 0, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The last instant of a YYYY-MM-DD, in the business's timezone.
 *
 * This is the cutoff a count is taken at, so it includes the whole day: a
 * layer received at 23:30 on the 31st is inside the 31st, and one received at
 * 00:30 on 1 January is not.
 */
export function endOfBusinessDay(ymd: string): Date | null {
  const m = YMD.exec(ymd.trim());
  if (!m) return null;
  const d = businessInstant(Number(m[1]), Number(m[2]), Number(m[3]), 23, 59, 59, 999);
  return Number.isNaN(d.getTime()) ? null : d;
}
