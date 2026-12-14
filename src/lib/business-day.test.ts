import { describe, expect, it } from "vitest";
import {
  BUSINESS_ZONE,
  businessDayOf,
  businessInstant,
  businessToday,
  endOfBusinessDay,
  startOfBusinessDay,
} from "./business-day";

/**
 * Every assertion here is on an absolute UTC instant, never on a local-time
 * getter. That is the point: these functions have to give the same answer on a
 * laptop in Boston and on a server in UTC, so a test that reads
 * `.getHours()` would pass on one and fail on the other while testing nothing.
 */

describe("endOfBusinessDay", () => {
  it("is the last millisecond of the day in Boston, not in UTC", () => {
    // 31 Dec is EST (UTC-5), so the day ends at 04:59:59.999 on 1 Jan UTC.
    expect(endOfBusinessDay("2026-12-31")!.toISOString()).toBe("2027-01-01T04:59:59.999Z");
  });

  it("follows daylight saving", () => {
    // July is EDT (UTC-4): one hour earlier in UTC than the December case.
    expect(endOfBusinessDay("2026-07-01")!.toISOString()).toBe("2026-07-02T03:59:59.999Z");
  });

  it("gets the day either side of the spring-forward switch right", () => {
    // DST begins 08 Mar 2026. The 7th ends on EST, the 8th on EDT.
    expect(endOfBusinessDay("2026-03-07")!.toISOString()).toBe("2026-03-08T04:59:59.999Z");
    expect(endOfBusinessDay("2026-03-08")!.toISOString()).toBe("2026-03-09T03:59:59.999Z");
  });

  it("gets the day either side of the fall-back switch right", () => {
    // DST ends 01 Nov 2026.
    expect(endOfBusinessDay("2026-10-31")!.toISOString()).toBe("2026-11-01T03:59:59.999Z");
    expect(endOfBusinessDay("2026-11-01")!.toISOString()).toBe("2026-11-02T04:59:59.999Z");
  });

  it("refuses anything that is not a plain date", () => {
    expect(endOfBusinessDay("31/12/2026")).toBeNull();
    expect(endOfBusinessDay("2026-12-31T00:00:00Z")).toBeNull();
    expect(endOfBusinessDay("last tuesday")).toBeNull();
    expect(endOfBusinessDay("")).toBeNull();
  });
});

describe("startOfBusinessDay", () => {
  it("is midnight in Boston", () => {
    expect(startOfBusinessDay("2026-01-01")!.toISOString()).toBe("2026-01-01T05:00:00.000Z");
    expect(startOfBusinessDay("2026-07-01")!.toISOString()).toBe("2026-07-01T04:00:00.000Z");
  });

  it("comes before the end of the same day", () => {
    for (const day of ["2026-01-01", "2026-03-08", "2026-07-04", "2026-11-01", "2026-12-31"]) {
      expect(startOfBusinessDay(day)!.getTime()).toBeLessThan(endOfBusinessDay(day)!.getTime());
    }
  });
});

describe("businessDayOf", () => {
  it("labels an instant with the Boston date, not the UTC one", () => {
    // The exact instant endOfBusinessDay("2026-12-31") returns. Calling
    // toISOString().slice(0, 10) on it would label the year-end count 2027.
    expect(businessDayOf(new Date("2027-01-01T04:59:59.999Z"))).toBe("2026-12-31");
    // One millisecond later is a new day, and a new tax year.
    expect(businessDayOf(new Date("2027-01-01T05:00:00.000Z"))).toBe("2027-01-01");
  });

  it("round-trips every day of a year, DST switches included", () => {
    const day = new Date("2026-01-01T12:00:00Z");
    for (let i = 0; i < 365; i++) {
      const ymd = businessDayOf(day);
      expect(businessDayOf(endOfBusinessDay(ymd)!)).toBe(ymd);
      expect(businessDayOf(startOfBusinessDay(ymd)!)).toBe(ymd);
      day.setUTCDate(day.getUTCDate() + 1);
    }
  });
});

describe("businessToday", () => {
  it("reads the clock in Boston", () => {
    // 00:30 UTC on 14 Dec is still the 13th in Boston — the window the
    // valuation lost an evening's work in.
    expect(businessToday(new Date("2026-12-14T00:30:00Z"))).toBe("2026-12-13");
    expect(businessToday(new Date("2026-12-14T05:30:00Z"))).toBe("2026-12-14");
  });
});

describe("businessInstant", () => {
  it("maps a Boston wall-clock time to the right instant", () => {
    expect(businessInstant(2026, 12, 31, 23, 30).toISOString()).toBe("2027-01-01T04:30:00.000Z");
    expect(businessInstant(2027, 1, 1, 0, 30).toISOString()).toBe("2027-01-01T05:30:00.000Z");
  });

  it("names the zone it works in", () => {
    expect(BUSINESS_ZONE).toBe("America/New_York");
  });
});
