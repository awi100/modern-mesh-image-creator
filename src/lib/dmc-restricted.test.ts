import { describe, it, expect } from "vitest";
import {
  isRestricted,
  restrictionReason,
  restrictedAmong,
  RESTRICTED_COLORS,
} from "./dmc-restricted";
import { isUnbuyableInPearl5 } from "./dmc-availability";
import { DMC_PEARL_COTTON } from "./dmc-pearl-cotton";

describe("isRestricted", () => {
  it("gates 01 and 03", () => {
    expect(isRestricted("01")).toBe(true);
    expect(isRestricted("03")).toBe(true);
  });

  it("accepts either spelling, since a stored design may not be padded", () => {
    expect(isRestricted("1")).toBe(true);
    expect(isRestricted("3")).toBe(true);
  });

  it("does not gate the classic range", () => {
    for (const n of ["310", "909", "BLANC", "ECRU", "B5200", "3866"]) {
      expect(isRestricted(n), n).toBe(false);
    }
  });

  it("does not gate 300 or 310 by digit-prefix accident", () => {
    // "03" is a prefix of nothing here, but "3" normalising to "03" is the
    // kind of slip that would quietly gate a classic brown.
    expect(isRestricted("300")).toBe(false);
    expect(isRestricted("30")).toBe(false);
  });

  it("does not gate the other available new-range colours", () => {
    for (const n of ["30", "32", "33", "34", "35"]) {
      expect(isRestricted(n), n).toBe(false);
    }
  });
});

describe("the two lists are about different things", () => {
  it("gates only colours that CAN be bought", () => {
    // A restricted colour is one worth asking about, not one that is
    // impossible. If it were unbuyable it would belong in the other list and
    // the user would get two contradictory panels.
    for (const n of RESTRICTED_COLORS) {
      expect(isUnbuyableInPearl5(n), n).toBe(false);
    }
  });

  it("gates only colours that exist in the palette", () => {
    const palette = new Set(DMC_PEARL_COTTON.map((c) => c.dmcNumber));
    for (const n of RESTRICTED_COLORS) {
      expect(palette.has(n), `palette is missing ${n}`).toBe(true);
    }
  });
});

describe("restrictionReason", () => {
  it("explains a gated colour and says nothing for the rest", () => {
    expect(restrictionReason("01")).toContain("Pearl Cotton Size 5");
    expect(restrictionReason("310")).toBeNull();
  });
});

describe("restrictedAmong", () => {
  it("picks out the gated ones in order, de-duplicated", () => {
    expect(restrictedAmong(["310", "03", "909", "01", "3", "BLANC"])).toEqual(["03", "01"]);
  });

  it("returns nothing for an all-classic design", () => {
    expect(restrictedAmong(["310", "909"])).toEqual([]);
  });
});
