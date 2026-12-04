import { describe, it, expect } from "vitest";
import {
  TARGET_FOR,
  LOW_ON_HAND,
  defaultSupplyTarget,
  targetFor,
  suggestPickup,
  isLowOnHand,
} from "./stock-targets";

describe("house defaults", () => {
  it("keeps canvases at 30 and kits at 10", () => {
    expect(targetFor("canvas")).toBe(30);
    expect(targetFor("kit")).toBe(10);
  });

  it("still flags a canvas low below 20, as the old hardcoded pair did", () => {
    expect(LOW_ON_HAND).toBe(20);
    expect(isLowOnHand("canvas", 19)).toBe(true);
    expect(isLowOnHand("canvas", 20)).toBe(false);
  });
});

describe("supply defaults by name", () => {
  it("gives needle minders 30", () => {
    expect(defaultSupplyTarget("Avocado Needle Minder")).toBe(30);
    expect(defaultSupplyTarget("NDLPT Tote Needle Minder")).toBe(30);
    // Spelled as one word somewhere down the line.
    expect(defaultSupplyTarget("Shamrock Needleminder")).toBe(30);
  });

  it("gives snip scissors 25", () => {
    expect(defaultSupplyTarget("Blue Super Snip Scissors")).toBe(25);
    expect(defaultSupplyTarget("Purple Super Snip Scissors")).toBe(25);
  });

  it("does not treat embroidery scissors as snips", () => {
    // A different, slower product — matching "scissors" would have swept it in.
    expect(defaultSupplyTarget("Gold Embroidery Scissors")).toBe(10);
  });

  it("gives everything else 10", () => {
    expect(defaultSupplyTarget("Large Project Bag")).toBe(10);
    expect(defaultSupplyTarget("Tapestry Needles")).toBe(10);
    expect(defaultSupplyTarget("White Self-Finishing Ornament")).toBe(10);
    expect(defaultSupplyTarget(null)).toBe(TARGET_FOR.supply);
  });

  it("ignores case, so a rename to Title Case or SHOUTING still matches", () => {
    expect(defaultSupplyTarget("LEMON NEEDLE MINDER")).toBe(30);
    expect(defaultSupplyTarget("navy super snip scissors")).toBe(25);
  });
});

describe("overrides", () => {
  it("wins over the house default for every kind", () => {
    expect(targetFor("canvas", 5)).toBe(5);
    expect(targetFor("kit", 40)).toBe(40);
    expect(targetFor("supply", 3, "Avocado Needle Minder")).toBe(3);
  });

  it("treats 0 as a real target, not as absent", () => {
    // "Keep none of this in Boston" — the reason the code tests for
    // null/undefined rather than falsiness.
    expect(targetFor("canvas", 0)).toBe(0);
    expect(suggestPickup("canvas", 100, 0, 0)).toBe(0);
    expect(isLowOnHand("canvas", 0, 0)).toBe(false);
  });

  it("falls back to the default on null and undefined", () => {
    expect(targetFor("kit", null)).toBe(10);
    expect(targetFor("kit", undefined)).toBe(10);
    expect(targetFor("supply", null, "Pink Jeep Needle Minder")).toBe(30);
  });
});

describe("suggestPickup", () => {
  it("tops on-hand up to the target", () => {
    expect(suggestPickup("canvas", 100, 12)).toBe(18);
    expect(suggestPickup("kit", 100, 4)).toBe(6);
    expect(suggestPickup("supply", 300, 7, null, "Hot Dog Needle Minder")).toBe(23);
  });

  it("never asks for more than Andover holds", () => {
    expect(suggestPickup("canvas", 5, 0)).toBe(5);
    expect(suggestPickup("supply", 2, 0, null, "Blue Super Snip Scissors")).toBe(2);
  });

  it("asks for nothing when already at or above target", () => {
    expect(suggestPickup("canvas", 100, 30)).toBe(0);
    expect(suggestPickup("canvas", 100, 45)).toBe(0);
    // Every needle minder we hold is well past 30 at home, which is exactly
    // why the page's default view should stop listing them.
    expect(suggestPickup("supply", 300, 373, null, "Avocado Needle Minder")).toBe(0);
  });

  it("asks for nothing when Andover is empty", () => {
    expect(suggestPickup("kit", 0, 0)).toBe(0);
  });
});

describe("isLowOnHand", () => {
  it("scales the low mark with the target instead of using one number", () => {
    // 10-kit target: low below 7, not below the old flat 20 — which would have
    // flagged every kit in the building forever.
    expect(isLowOnHand("kit", 6)).toBe(true);
    expect(isLowOnHand("kit", 7)).toBe(false);
    // 25 snips → below 17.
    expect(isLowOnHand("supply", 16, null, "Navy Super Snip Scissors")).toBe(true);
    expect(isLowOnHand("supply", 17, null, "Navy Super Snip Scissors")).toBe(false);
  });

  it("judges a design with its own target against that target", () => {
    // Wants 12, sitting at 10: fine. The old code flagged anything under 20.
    expect(isLowOnHand("canvas", 10, 12)).toBe(false);
    expect(isLowOnHand("canvas", 7, 12)).toBe(true);
  });
});
