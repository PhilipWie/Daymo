// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { retryUntilDone } from "./send-queue";

let visibility: DocumentVisibilityState;

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pass = (time: number) => vi.advanceTimersByTimeAsync(time);
function become(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("retries that wait while the window is hidden", () => {
  it("stop when it is hidden and go on at once when it is back", async () => {
    const attempt = vi.fn().mockResolvedValue(false);
    const reload = retryUntilDone(attempt, { waitsWhileHidden: true });
    void reload();
    await pass(0);
    become("hidden");
    await pass(10 * 60_000);
    expect(attempt).toHaveBeenCalledTimes(1);
    attempt.mockResolvedValue(true);
    become("visible");
    await pass(0);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("go on to find out what became of a change, and only until that is known", async () => {
    visibility = "hidden";
    const attempt = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const reload = retryUntilDone(attempt, { waitsWhileHidden: true });
    void reload(true);
    await pass(5_000);
    expect(attempt).toHaveBeenCalledTimes(2);
    void reload();
    await pass(60_000);
    expect(attempt).toHaveBeenCalledTimes(2);
  });
});
