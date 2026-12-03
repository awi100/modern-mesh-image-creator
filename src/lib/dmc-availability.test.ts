import { describe, it, expect } from "vitest";
import {
  availabilityInPearl5,
  isUnbuyableInPearl5,
  isNewRange,
  normalizeDmcNumber,
  unbuyableAmong,
  availabilityNote,
  NEW_RANGE_IN_PEARL_5,
  UNAVAILABLE_IN_PEARL_5,
} from "./dmc-availability";
import { DMC_PEARL_COTTON } from "./dmc-pearl-cotton";

describe("normalizeDmcNumber", () => {
  it("zero-pads the new range so '3' and '03' are one colour", () => {
    expect(normalizeDmcNumber("3")).toBe("03");
    expect(normalizeDmcNumber("03")).toBe("03");
    expect(normalizeDmcNumber(" 7 ")).toBe("07");
    expect(normalizeDmcNumber("35")).toBe("35");
  });

  it("leaves classic numbers alone", () => {
    // THE trap: 300 is a classic brown, not colour 30 with a digit added.
    expect(normalizeDmcNumber("300")).toBe("300");
    expect(normalizeDmcNumber("310")).toBe("310");
    expect(normalizeDmcNumber("150")).toBe("150");
    expect(normalizeDmcNumber("3866")).toBe("3866");
  });

  it("leaves the named colours alone", () => {
    expect(normalizeDmcNumber("BLANC")).toBe("BLANC");
    expect(normalizeDmcNumber("ECRU")).toBe("ECRU");
    expect(normalizeDmcNumber("B5200")).toBe("B5200");
  });

  it("does not invent a new-range number from 00 or 36", () => {
    expect(normalizeDmcNumber("00")).toBe("00");
    expect(normalizeDmcNumber("36")).toBe("36");
  });
});

describe("isNewRange", () => {
  it("accepts 01-35 in either spelling", () => {
    expect(isNewRange("01")).toBe(true);
    expect(isNewRange("1")).toBe(true);
    expect(isNewRange("35")).toBe(true);
  });

  it("rejects classic numbers and names", () => {
    for (const n of ["150", "300", "310", "3866", "BLANC", "ECRU", "B5200", "36", "00"]) {
      expect(isNewRange(n), n).toBe(false);
    }
  });
});

describe("availabilityInPearl5", () => {
  it("calls the seven DMC spins in Size 5 available", () => {
    for (const n of ["01", "03", "30", "32", "33", "34", "35"]) {
      expect(availabilityInPearl5(n), n).toBe("available");
    }
  });

  it("calls the rest of the new range unavailable", () => {
    for (const n of ["02", "04", "19", "23", "27", "29", "31"]) {
      expect(availabilityInPearl5(n), n).toBe("unavailable");
    }
  });

  it("makes NO claim about the classic range", () => {
    // Guessing here would send someone to re-colour a design that is fine.
    for (const n of ["150", "310", "909", "3866", "BLANC", "ECRU", "B5200"]) {
      expect(availabilityInPearl5(n), n).toBe("unverified");
    }
  });

  it("agrees whether or not the number is padded", () => {
    expect(availabilityInPearl5("3")).toBe("available");
    expect(availabilityInPearl5("4")).toBe("unavailable");
  });
});

describe("isUnbuyableInPearl5", () => {
  it("is true only for a positive finding, never for an unchecked colour", () => {
    expect(isUnbuyableInPearl5("04")).toBe(true);
    expect(isUnbuyableInPearl5("03")).toBe(false);
    expect(isUnbuyableInPearl5("310")).toBe(false);
  });
});

describe("UNAVAILABLE_IN_PEARL_5", () => {
  it("is the 28 numbers of the range that are not among the seven", () => {
    expect(UNAVAILABLE_IN_PEARL_5).toHaveLength(28);
    expect(UNAVAILABLE_IN_PEARL_5.length + NEW_RANGE_IN_PEARL_5.size).toBe(35);
  });

  it("holds no colour that is also listed as available", () => {
    for (const n of UNAVAILABLE_IN_PEARL_5) {
      expect(NEW_RANGE_IN_PEARL_5.has(n), n).toBe(false);
    }
  });

  it("spells every entry the way the palette does", () => {
    // The palette's keys are what a stored design carries, so a mismatch here
    // would mean the warning silently never fires.
    const palette = new Set(DMC_PEARL_COTTON.map((c) => c.dmcNumber));
    for (const n of UNAVAILABLE_IN_PEARL_5) {
      expect(palette.has(n), `palette is missing ${n}`).toBe(true);
    }
    for (const n of NEW_RANGE_IN_PEARL_5) {
      expect(palette.has(n), `palette is missing ${n}`).toBe(true);
    }
  });
});

describe("unbuyableAmong", () => {
  it("picks out only the unbuyable ones, in the order given", () => {
    expect(unbuyableAmong(["310", "04", "909", "19", "03"])).toEqual(["04", "19"]);
  });

  it("de-duplicates, including across spellings", () => {
    expect(unbuyableAmong(["04", "4", "04"])).toEqual(["04"]);
  });

  it("returns nothing for an all-classic design", () => {
    expect(unbuyableAmong(["310", "909", "BLANC"])).toEqual([]);
  });

  it("handles an empty list", () => {
    expect(unbuyableAmong([])).toEqual([]);
  });
});

describe("availabilityNote", () => {
  it("explains an unbuyable colour and says nothing for an unchecked one", () => {
    expect(availabilityNote("04")).toContain("Pearl Cotton Size 5");
    expect(availabilityNote("03")).toContain("Size 5");
    expect(availabilityNote("310")).toBeNull();
  });
});
