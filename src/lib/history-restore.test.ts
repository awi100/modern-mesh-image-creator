import { describe, expect, it } from "vitest";
import { noteHistoryPop, takeHistoryRestore } from "./history-restore";

const popstate = () => ({ type: "popstate" }) as Event;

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

  it("is true when asked while the popstate is being dispatched, before any pop was recorded", () => {
    // The order a reloaded page gives: Next's listener renders the page and
    // runs the editor's effects before ours has recorded anything.
    expect(takeHistoryRestore("/design/a", 1000, 5000, popstate())).toBe(true);
  });

  it("answering during the dispatch leaves nothing for a later ordinary load", () => {
    noteHistoryPop("/design/a", 1000);
    expect(takeHistoryRestore("/design/a", 1001, 5000, popstate())).toBe(true);
    expect(takeHistoryRestore("/design/a", 1002, 5000, undefined)).toBe(false);
  });

  it("another event in progress is not a Back/Forward", () => {
    expect(takeHistoryRestore("/design/a", 1000, 5000, { type: "click" } as Event)).toBe(false);
  });
});
