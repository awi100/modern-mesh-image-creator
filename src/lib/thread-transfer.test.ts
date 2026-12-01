import { describe, it, expect } from "vitest";
import { planThreadTransfer } from "./thread-transfer";

describe("planThreadTransfer", () => {
  it("moves skeins from the kit pile into the retail bin", () => {
    expect(planThreadTransfer({ requested: 12, skeins: 167, retail: 0 })).toEqual({
      moved: 12, skeins: 155, retail: 12, short: 0,
    });
  });

  it("moves them back again", () => {
    expect(planThreadTransfer({ requested: -5, skeins: 155, retail: 12 })).toEqual({
      moved: -5, skeins: 160, retail: 7, short: 0,
    });
  });

  // The whole reason this is a function: a transfer that failed to conserve
  // would invent thread for kit planning to size an order against.
  it.each([
    [12, 167, 0], [-5, 155, 12], [999, 11, 0], [-999, 3, 4], [0, 50, 50],
  ])("conserves the total (requested %i, skeins %i, retail %i)", (requested, skeins, retail) => {
    const p = planThreadTransfer({ requested, skeins, retail });
    expect(p.skeins + p.retail).toBe(skeins + retail);
  });

  it("never moves more than the source pile holds", () => {
    expect(planThreadTransfer({ requested: 999, skeins: 11, retail: 0 })).toEqual({
      moved: 11, skeins: 0, retail: 11, short: 988,
    });
  });

  it("never pulls more back than the retail bin holds", () => {
    expect(planThreadTransfer({ requested: -999, skeins: 3, retail: 4 })).toEqual({
      moved: -4, skeins: 7, retail: 0, short: 995,
    });
  });

  it("leaves both piles alone on a zero request", () => {
    expect(planThreadTransfer({ requested: 0, skeins: 50, retail: 50 })).toMatchObject({
      moved: 0, skeins: 50, retail: 50, short: 0,
    });
  });

  it("reports the shortfall rather than silently moving less", () => {
    expect(planThreadTransfer({ requested: 12, skeins: 10, retail: 0 }).short).toBe(2);
  });

  // Same floor as stock-draw: a column that has already gone negative must not
  // let a transfer read it as a credit.
  it("floors negative counts to zero instead of trusting them", () => {
    expect(planThreadTransfer({ requested: 5, skeins: -3, retail: -2 })).toEqual({
      moved: 0, skeins: 0, retail: 0, short: 5,
    });
  });

  it("floors fractional counts and truncates a fractional request", () => {
    expect(planThreadTransfer({ requested: 2.9, skeins: 10.7, retail: 0.4 })).toEqual({
      moved: 2, skeins: 8, retail: 2, short: 0,
    });
  });

  it("treats a NaN request as no movement", () => {
    expect(planThreadTransfer({ requested: NaN, skeins: 10, retail: 1 })).toMatchObject({ moved: 0 });
  });
});
