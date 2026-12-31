import { afterEach, describe, expect, it, vi } from "vitest";

import { loadSnapshot, sendChange } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("in a browser without AbortSignal.any and timeout", () => {
  it("still sends, can cancel, and never rejects", async () => {
    vi.stubGlobal("AbortSignal", {});
    vi.stubGlobal(
      "fetch",
      (_: string, { signal }: RequestInit) =>
        new Promise((_, reject) => {
          if (signal!.aborted) reject(new DOMException("aborted", "AbortError"));
          signal!.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const cancel = new AbortController();
    const sent = sendChange({ type: "complete", id: "a", input: {} }, [], cancel.signal);

    cancel.abort();

    expect(await sent).toEqual({ outcome: { status: "offline" } });
    expect(await loadSnapshot([], 1)).toEqual({ status: "offline" });
  });
});
