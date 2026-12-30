import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { retryUntilDone, sendQueue } from "./send-queue";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A request whose answer the test gives. */
function request() {
  let answer: (value: string) => void = () => {};
  const promise = new Promise<string>((resolve) => (answer = resolve));
  return { send: vi.fn(() => promise), answer };
}

describe("sendQueue", () => {
  it("sends one after the other", async () => {
    const enqueue = sendQueue(1000);
    const [first, second] = [request(), request()];
    const results = [
      enqueue(first.send, "gave up", vi.fn()),
      enqueue(second.send, "gave up", vi.fn()),
    ];
    await vi.advanceTimersByTimeAsync(0);
    expect(second.send).not.toHaveBeenCalled();

    first.answer("one");
    await vi.advanceTimersByTimeAsync(0);
    second.answer("two");

    expect(await Promise.all(results)).toEqual(["one", "two"]);
  });

  it("goes on after a request without an answer, and passes on a late one", async () => {
    const enqueue = sendQueue(1000);
    const [first, second] = [request(), request()];
    const late = vi.fn();
    const one = enqueue(first.send, "gave up", late);
    const two = enqueue(second.send, "gave up", vi.fn());

    await vi.advanceTimersByTimeAsync(1000);
    expect(await one).toBe("gave up");
    expect(second.send).toHaveBeenCalled();

    second.answer("two");
    first.answer("one, late");

    expect(await two).toBe("two");
    expect(late).toHaveBeenCalledExactlyOnceWith("one, late");
  });
});

describe("retryUntilDone", () => {
  it("tries again with growing pauses until it works", async () => {
    let works = false;
    const attempt = vi.fn(async () => works);
    void retryUntilDone(attempt)();

    await vi.advanceTimersByTimeAsync(0);
    for (const [pause, calls] of [
      [999, 1],
      [1, 2],
      [1999, 2],
      [1, 3],
      [4000, 4],
    ] as const) {
      await vi.advanceTimersByTimeAsync(pause);
      expect(attempt).toHaveBeenCalledTimes(calls);
    }

    works = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(attempt).toHaveBeenCalledTimes(5);
  });

  it("tries at once when asked again during a pause", async () => {
    const attempt = vi.fn(async () => false);
    const start = retryUntilDone(attempt);
    void start();
    await vi.advanceTimersByTimeAsync(0);

    void start();
    await vi.advanceTimersByTimeAsync(0);

    expect(attempt).toHaveBeenCalledTimes(2);
  });
});
