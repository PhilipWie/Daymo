import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIRST_RUN_MS, RUN_EVERY_MS, startForgettingHistory } from "./forget-history";
import { withoutQueryDetails } from "./services/query-error";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("startForgettingHistory", () => {
  it("runs a while after the start and then once a day", async () => {
    const forget = vi.fn(async () => 0);
    startForgettingHistory(forget);

    await vi.advanceTimersByTimeAsync(FIRST_RUN_MS - 1);
    expect(forget).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(forget).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RUN_EVERY_MS - 1);
    expect(forget).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(forget).toHaveBeenCalledTimes(2);
  });

  it("does not run twice at once", async () => {
    let finish = () => {};
    const forget = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    startForgettingHistory(forget);

    await vi.advanceTimersByTimeAsync(FIRST_RUN_MS + 2 * RUN_EVERY_MS);
    expect(forget).toHaveBeenCalledTimes(1);

    finish();
    await vi.advanceTimersByTimeAsync(RUN_EVERY_MS);
    expect(forget).toHaveBeenCalledTimes(2);
  });

  it("logs an error without content, and runs again the next day", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cause = Object.assign(new Error("secret detail"), { code: "57P01" });
    const forget = vi.fn(() =>
      withoutQueryDetails(() =>
        Promise.reject(new DrizzleQueryError("update", ["secret"], cause)),
      ),
    );
    startForgettingHistory(forget);

    await vi.advanceTimersByTimeAsync(FIRST_RUN_MS);

    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]).toHaveLength(1);
    expect(log.mock.calls[0]![0]).toMatch(
      /^\d{4}-\d\d-\d\dT[\d:.]+Z Old history was not emptied: Database query failed \(57P01\)\.$/,
    );

    await vi.advanceTimersByTimeAsync(RUN_EVERY_MS);
    expect(forget).toHaveBeenCalledTimes(2);
  });
});
