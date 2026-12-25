import { describe, expect, it } from "vitest";
import { needsFirstSave, newDesignId, newDesignSaved, startNewDesign } from "@/lib/first-save";
import { FIRST_SAVE_DELAY_MS, FIRST_SAVE_RETRY_MS, firstSaveDelay } from "./useFirstSave";

const empty = { grid: [[null, null], [null, null]] };
const drawn = { grid: [[null, null], [null, "310"]] };

describe("needsFirstSave", () => {
  it("saves a new design once it has a stitch, on any layer", () => {
    expect(needsFirstSave({ designId: null, isDirty: true, layers: [empty, drawn] })).toBe(true);
  });
  it("leaves an empty canvas alone", () => {
    expect(needsFirstSave({ designId: null, isDirty: true, layers: [empty] })).toBe(false);
  });
  it("leaves a saved design to auto-save", () => {
    expect(needsFirstSave({ designId: "d1", isDirty: true, layers: [drawn] })).toBe(false);
    expect(needsFirstSave({ designId: null, isDirty: false, layers: [drawn] })).toBe(false);
  });
});

describe("firstSaveDelay", () => {
  it("is short the first time and waits out the gap after a failure", () => {
    expect(firstSaveDelay(5_000, null)).toBe(FIRST_SAVE_DELAY_MS);
    expect(firstSaveDelay(10_000, 5_000)).toBe(FIRST_SAVE_RETRY_MS - 5_000);
    expect(firstSaveDelay(500_000, 5_000)).toBe(FIRST_SAVE_DELAY_MS);
  });
});

describe("newDesignId", () => {
  it("is the same for every try at one design, and new for the next", () => {
    startNewDesign();
    const first = newDesignId();
    expect(newDesignId()).toBe(first);
    startNewDesign();
    const second = newDesignId();
    expect(second).not.toBe(first);
    newDesignSaved();
    expect(newDesignId()).not.toBe(second);
  });
});
