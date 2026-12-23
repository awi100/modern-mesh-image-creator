import { describe, expect, it } from "vitest";
import { noteHistoryPop, takeHistoryRestore } from "./history-restore";

describe("takeHistoryRestore", () => {
  it("is true for the page Back/Forward arrived at, once", () => {
    noteHistoryPop("/design/a", 1000);
    expect(takeHistoryRestore("/design/a", 2000)).toBe(true);
    expect(takeHistoryRestore("/design/a", 2001)).toBe(false);
  });

  it("is false for a page opened normally after Back to another page", () => {
    // Back to Home, then a design opened from Home: an ordinary load.
    noteHistoryPop("/", 1000);
    expect(takeHistoryRestore("/design/b", 2000)).toBe(false);
  });

  it("is false once the moment has passed", () => {
    noteHistoryPop("/design/a", 1000);
    expect(takeHistoryRestore("/design/a", 7000)).toBe(false);
  });

  it("is false with no Back/Forward at all", () => {
    noteHistoryPop("/x", 0);
    takeHistoryRestore("/x", 1);
    expect(takeHistoryRestore("/design/a", 2)).toBe(false);
  });
});
