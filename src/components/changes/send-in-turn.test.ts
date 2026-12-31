// Ending unanswered requests, late answers and versions, with fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SEND_TIMEOUT } from "@/lib/changes/send-queue";

import { turns } from "./send-in-turn";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Answer = { outcome: { status: string; versions?: object[] } };
const answer: Answer = { outcome: { status: "ok", versions: [{ id: "a", from: 1, to: 2 }] } };

/** A change whose answer the test gives. */
async function send(sendInTurn: ReturnType<typeof turns>, item: string, parent?: string) {
  const sent: {
    done: ReturnType<typeof vi.fn<(answer: Answer) => void>>;
    late: ReturnType<typeof vi.fn<(answer: Answer) => void>>;
    signal?: AbortSignal;
    reply?: (answer: Answer) => void;
  } = { done: vi.fn(), late: vi.fn() };
  sendInTurn<Answer>({
    item,
    parent,
    request: (signal) => {
      sent.signal = signal;
      return new Promise((resolve) => (sent.reply = resolve));
    },
    done: sent.done,
    late: sent.late,
  });
  await vi.advanceTimersByTimeAsync(0);
  return sent;
}

describe("turns", () => {
  it.each([
    ["the same item", ["a"], ["a"], true],
    ["its parent", ["a"], ["sub", "a"], true],
    ["its subtask", ["sub", "a"], ["a"], true],
    ["another item", ["a"], ["b"], false],
  ] as const)("before a request, ends an unanswered one of %s", async (_, first, next, ends) => {
    const sendInTurn = turns(vi.fn());
    const earlier = await send(sendInTurn, ...(first as readonly [string, string?]));
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT);
    expect(earlier.signal!.aborted).toBe(false);

    const later = await send(sendInTurn, ...(next as readonly [string, string?]));

    expect(earlier.signal!.aborted).toBe(ends);
    later.reply!(answer);
    await vi.advanceTimersByTimeAsync(0);
  });

  it("hands an answer after the timeout to `late` and records its versions", async () => {
    const record = vi.fn();
    const sent = await send(turns(record), "a");
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT);
    expect(sent.done).toHaveBeenCalledWith({ outcome: { status: "timeout" } });

    sent.reply!(answer);
    await vi.advanceTimersByTimeAsync(0);

    expect(sent.late).toHaveBeenCalledWith(answer);
    expect(record).toHaveBeenCalledWith("a", 1, 2);
  });
});
