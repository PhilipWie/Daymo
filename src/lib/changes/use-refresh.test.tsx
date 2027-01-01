// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { request } from "../request";

import { useRefresh } from "./use-refresh";

let visibility: DocumentVisibilityState;

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-dragging-entry");
});

const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time));
const become = (state: DocumentVisibilityState) =>
  act(async () => {
    visibility = state;
    document.dispatchEvent(new Event("visibilitychange"));
  });
const focus = () => act(async () => void window.dispatchEvent(new Event("focus")));

describe("useRefresh", () => {
  it("reads every minute", async () => {
    const read = vi.fn();
    renderHook(() => useRefresh(read));
    await pass(59_000);
    expect(read).not.toHaveBeenCalled();
    await pass(1_000);
    expect(read).toHaveBeenCalledTimes(1);
    await pass(120_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("reads nothing while the window is hidden, and on coming back if it is old", async () => {
    const read = vi.fn();
    renderHook(() => useRefresh(read));
    await become("hidden");
    await pass(10 * 60_000);
    expect(read).not.toHaveBeenCalled();
    await become("visible");
    await focus();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("leaves what is still young on coming back, unless every return reads", async () => {
    const young = vi.fn();
    const every = vi.fn();
    renderHook(() => useRefresh(young));
    renderHook(() => useRefresh(every, { onReturn: true }));
    await pass(20_000);
    await focus();
    // Focus and visibility come together.
    await become("visible");
    expect(young).not.toHaveBeenCalled();
    expect(every).toHaveBeenCalledTimes(1);
  });

  it("does not read again while a read is running", async () => {
    let end!: () => void;
    const read = vi.fn(() => new Promise<void>((done) => (end = done)));
    renderHook(() => useRefresh(read, { onReturn: true }));
    await pass(5 * 60_000);
    await focus();
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => end());
    await pass(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("goes by when it was read last, by whatever way", async () => {
    const read = vi.fn();
    let readAt = Date.now() - 45_000;
    renderHook(() => useRefresh(read, { readAt: () => readAt }));
    await pass(15_000);
    expect(read).toHaveBeenCalledTimes(1);
    // It failed, so the time of the last read stays.
    await pass(59_000);
    expect(read).toHaveBeenCalledTimes(1);
    readAt = Date.now() + 500;
    await pass(30_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads on after a session that had ended, if the try on coming back is offline", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
    await request("/x", {});
    vi.unstubAllGlobals();
    // Gets no answer, so nothing says how it is with the session.
    const read = vi.fn();
    renderHook(() => useRefresh(read));
    await pass(5 * 60_000);
    expect(read).not.toHaveBeenCalled();
    await focus();
    expect(read).toHaveBeenCalledTimes(1);
    await pass(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("waits while something is dragged", async () => {
    const read = vi.fn();
    renderHook(() => useRefresh(read));
    document.documentElement.setAttribute("data-dragging-entry", "");
    await pass(90_000);
    expect(read).not.toHaveBeenCalled();
    document.documentElement.removeAttribute("data-dragging-entry");
    await pass(1_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
