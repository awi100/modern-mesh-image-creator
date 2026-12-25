import { describe, expect, it } from "vitest";
import { inches } from "./inches";

describe("inches", () => {
  it("cuts a long size to two places and leaves short ones alone", () => {
    expect(`${inches(60 / 18)} ${inches(8)} ${inches(4.5)} ${inches(34 / 18)}`).toBe("3.33 8 4.5 1.89");
  });
});
