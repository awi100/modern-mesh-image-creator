import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepShape, MAX_SHAPES, readShape, SHAPES_KEY } from "./shape-memory";

let kept: Map<string, string>;
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("remembers each design's shape, and forgets it when taken off", () => {
  expect(keepShape("a", "heart")).toBe(true);
  keepShape("b", "belt");
  keepShape("a", "bell");
  expect([readShape("a"), readShape("b"), readShape("c")]).toEqual(["bell", "belt", null]);
  keepShape("a", null);
  expect(readShape("a")).toBeNull();
  expect(readShape("b")).toBe("belt");
});

it("lets the oldest go past the limit", () => {
  for (let i = 0; i <= MAX_SHAPES; i++) keepShape(`d${i}`, "oval");
  expect(readShape("d0")).toBeNull();
  expect(readShape("d1")).toBe("oval");
  expect(readShape(`d${MAX_SHAPES}`)).toBe("oval");
});

it("survives anything already there", () => {
  for (const bad of ["{", "null", "{}", '[1,["a","sock"],["b","heart"]]']) {
    kept.set(SHAPES_KEY, bad);
    expect(readShape("a")).toBeNull();
  }
  expect(readShape("b")).toBe("heart");
});

it("says so when the browser keeps nothing", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {
      throw new Error("full");
    },
  });
  expect(keepShape("a", "heart")).toBe(false);
  expect(keepShape("a", null)).toBe(true);
});
