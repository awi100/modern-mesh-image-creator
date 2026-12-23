import { describe, expect, it, vi } from "vitest";
import { beginLeaveSave, hurryLeaveSave, pendingLeaveSave } from "./leave-save";

const settled = async (p: Promise<void> | null) => {
  let done = false;
  void p?.then(() => {
    done = true;
  });
  // Enough turns for a chain of saves for one design to settle.
  for (let i = 0; i < 20; i++) await Promise.resolve();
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
    save.scheduleRetry(run, 30_000);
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
    save.scheduleRetry(run, 30_000);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(1);
    save.finish();
    vi.useRealTimers();
  });

  it("a retry its timer already sent is not sent again by hurrying", () => {
    vi.useFakeTimers();
    const save = beginLeaveSave("h");
    const run = vi.fn();
    save.scheduleRetry(run, 1_000);
    vi.advanceTimersByTime(1_000); // sent, and still on its way
    expect(run).toHaveBeenCalledTimes(1);
    hurryLeaveSave("h"); // the design is opened again
    expect(run).toHaveBeenCalledTimes(1);
    expect(save.hurried).toBe(true);
    save.finish();
    vi.useRealTimers();
  });

  it("a retry scheduled after finishing still runs once, and is not hurried", () => {
    vi.useFakeTimers();
    const save = beginLeaveSave("i");
    save.finish();
    const run = vi.fn();
    save.scheduleRetry(run, 1_000);
    hurryLeaveSave("i");
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(run).toHaveBeenCalledTimes(1);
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

  it("one that finished while still waiting for an earlier one keeps the earlier one pending", async () => {
    const first = beginLeaveSave("j"); // hangs
    const second = beginLeaveSave("j");
    second.finish(); // landed, but the first is still on its way
    const third = beginLeaveSave("j");
    third.finish();
    const waiting = pendingLeaveSave("j");
    expect(waiting).not.toBeNull();
    expect(await settled(waiting)).toBe(false);

    // Opening the design hurries the first, too.
    const run = vi.fn();
    vi.useFakeTimers();
    first.scheduleRetry(run, 30_000);
    hurryLeaveSave("j");
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();

    first.finish();
    expect(await settled(waiting)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(pendingLeaveSave("j")).toBeNull();
  });
});
