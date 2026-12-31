import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createLimiter, LIMITS, type Entered, type Limiter } from "./limit";

let time: number;
const now = () => time;

beforeEach(() => {
  time = 0;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function taken(limiter: Limiter, user = "a") {
  const entered = await limiter.enter(user);
  if (entered.status !== "ok") throw new Error(entered.status);
  return entered.release;
}

/** What has become of a request, without waiting for it. */
function watch(entering: Promise<Entered>) {
  const seen: { result?: Entered } = {};
  void entering.then((result) => (seen.result = result));
  return seen;
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("the places", () => {
  it("has the numbers of the issue", () => {
    expect(LIMITS).toMatchObject({
      atOnce: 4,
      waiting: 20,
      waitMs: 10_000,
      perWindow: 300,
      windowMs: 60_000,
    });
  });

  it("are given in the order of arrival", async () => {
    const limiter = createLimiter({ now });
    const running = await Promise.all([1, 2, 3, 4].map(() => taken(limiter)));
    const order: number[] = [];
    const waiting = [0, 1, 2].map((index) =>
      limiter.enter("a").then((entered) => {
        order.push(index);
        return entered;
      }),
    );
    await settle();
    expect(limiter.state("a")).toEqual({ running: 4, waiting: 3 });

    for (const release of running.slice(0, 3)) release();
    await Promise.all(waiting);

    expect(order).toEqual([0, 1, 2]);
    expect(limiter.state("a")).toEqual({ running: 4, waiting: 0 });
  });

  it("are not given to one that waited too long", async () => {
    const limiter = createLimiter({ now, atOnce: 1 });
    const release = await taken(limiter);
    const seen = watch(limiter.enter("a"));

    await vi.advanceTimersByTimeAsync(LIMITS.waitMs - 1);
    expect(seen.result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);

    expect(seen.result).toEqual({
      status: "limited",
      retryAfter: LIMITS.busyRetrySeconds,
      report: true,
    });
    expect(limiter.state("a")).toEqual({ running: 1, waiting: 0 });
    time = LIMITS.windowMs;
    release();
    expect(limiter.state("a")).toBeUndefined();
  });

  it("refuses at once when the queue is full", async () => {
    const limiter = createLimiter({ now, atOnce: 1, waiting: 2 });
    await taken(limiter);
    void limiter.enter("a");
    void limiter.enter("a");

    expect(await limiter.enter("a")).toMatchObject({ status: "limited", report: true });
    expect(await limiter.enter("a")).toMatchObject({ status: "limited", report: false });
    expect(limiter.state("a")).toEqual({ running: 1, waiting: 2 });
  });

  it("of one user are no concern of another", async () => {
    const limiter = createLimiter({ now, atOnce: 1, waiting: 0, perWindow: 1 });
    limiter.count("a");
    await taken(limiter, "a");

    expect(limiter.count("a").status).toBe("limited");
    expect((await limiter.enter("a")).status).toBe("limited");
    expect(limiter.count("b").status).toBe("ok");
    expect((await limiter.enter("b")).status).toBe("ok");
  });

  it("are released only once", async () => {
    const limiter = createLimiter({ now, atOnce: 2 });
    const first = await taken(limiter);
    await taken(limiter);

    first();
    first();

    expect(limiter.state("a")).toEqual({ running: 1, waiting: 0 });
  });

  it("are not waited for by one who went away", async () => {
    const limiter = createLimiter({ now, atOnce: 1 });
    const release = await taken(limiter);
    const gone = new AbortController();
    const seen = watch(limiter.enter("a", gone.signal));
    const next = watch(limiter.enter("a"));

    gone.abort();
    await settle();
    expect(seen.result).toEqual({ status: "aborted" });
    expect(limiter.state("a")).toEqual({ running: 1, waiting: 1 });

    release();
    await settle();
    expect(next.result?.status).toBe("ok");
    expect(await limiter.enter("a", gone.signal)).toEqual({ status: "aborted" });
    // No timer of the ones that are done is left.
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the window", () => {
  it("takes so many requests, and the next one again", () => {
    const limiter = createLimiter({ now });
    for (let request = 0; request < LIMITS.perWindow; request++) {
      expect(limiter.count("a").status).toBe("ok");
    }

    expect(limiter.count("a")).toEqual({ status: "limited", retryAfter: 60, report: true });
    time = 59_001;
    expect(limiter.count("a")).toEqual({ status: "limited", retryAfter: 1, report: false });
    time = 60_000;
    expect(limiter.count("a")).toEqual({ status: "ok" });
  });

  it("is forgotten when it is over and nothing runs or waits", async () => {
    const limiter = createLimiter({ now });
    limiter.count("a");
    limiter.count("b");
    const release = await taken(limiter, "b");

    time = LIMITS.windowMs;
    limiter.count("c");

    expect(limiter.state("a")).toBeUndefined();
    expect(limiter.state("b")).toEqual({ running: 1, waiting: 0 });
    release();
    expect(limiter.state("b")).toBeUndefined();
  });
});
