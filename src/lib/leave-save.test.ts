import { describe, expect, it, vi } from "vitest";
import { beginLeaveSave, hurryLeaveSave, pendingLeaveSave } from "./leave-save";

const settled = async (p: Promise<void> | null) => {
  let done = false;
  void p?.then(() => {
    done = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  return done;
};

describe("leave-save", () => {
  it("is pending from the moment it starts until it finishes", async () => {
    const save = beginLeaveSave("a");
    const waiting = pendingLeaveSave("a");
    expect(waiting).not.toBeNull();
    expect(await settled(waiting)).toBe(false);
    save.finish();
    expect(await settled(waiting)).toBe(true);
    await Promise.resolve();
    expect(pendingLeaveSave("a")).toBeNull();
  });

  it("is per design", () => {
    const save = beginLeaveSave("b");
    expect(pendingLeaveSave("c")).toBeNull();
    save.finish();
  });

  it("hurrying sends a waiting retry at once, and marks it hurried", () => {
    vi.useFakeTimers();
    const save = beginLeaveSave("d");
    const run = vi.fn();
    const timer = setTimeout(run, 30_000);
    save.waitRetry(run, timer);
    expect(save.hurried).toBe(false);
    hurryLeaveSave("d");
    expect(run).toHaveBeenCalledTimes(1);
    expect(save.hurried).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(1); // the timer was cancelled
    save.finish();
    vi.useRealTimers();
  });

  it("a retry scheduled after hurrying is sent at once too", () => {
    vi.useFakeTimers();
    const save = beginLeaveSave("e");
    hurryLeaveSave("e"); // an attempt was in flight: nothing to send yet
    const run = vi.fn();
    save.waitRetry(run, setTimeout(run, 30_000));
    expect(run).toHaveBeenCalledTimes(1);
    save.finish();
    vi.useRealTimers();
  });

  it("finishing twice is harmless", async () => {
    const save = beginLeaveSave("f");
    save.finish();
    save.finish();
    expect(await settled(pendingLeaveSave("f"))).toBe(false); // none pending
  });

  it("a second one for the same design waits for the first as well", async () => {
    const first = beginLeaveSave("g");
    const second = beginLeaveSave("g");
    const waiting = pendingLeaveSave("g");
    second.finish();
    expect(await settled(waiting)).toBe(false);
    first.finish();
    expect(await settled(waiting)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(pendingLeaveSave("g")).toBeNull();
  });
});
