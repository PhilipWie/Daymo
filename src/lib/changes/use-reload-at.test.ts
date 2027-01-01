// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useReloadAt } from "./use-reload-at";

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-31T12:00:00Z") }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = "2026-12-31T12:01:00.000Z";

it("reloads at the time, then a few times more while it stays the same", () => {
  const reload = vi.fn();
  const view = renderHook((time: string | undefined) => useReloadAt(time, reload), {
    initialProps: at as string | undefined,
  });
  vi.advanceTimersByTime(59_000);
  expect(reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1_000);
  expect(reload).toHaveBeenCalledTimes(1);
  // The clock of the server was behind.
  vi.advanceTimersByTime(2_000);
  view.rerender(at);
  expect(reload).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(3_600_000);
  expect(reload).toHaveBeenCalledTimes(6);
});

it("stops once the time is another one", () => {
  const reload = vi.fn();
  const view = renderHook((time: string | undefined) => useReloadAt(time, reload), {
    initialProps: at as string | undefined,
  });
  vi.advanceTimersByTime(60_000);
  view.rerender(undefined);
  vi.advanceTimersByTime(3_600_000);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("waits with a time that passes in a hidden window until that is seen again", () => {
  let visibility: DocumentVisibilityState = "hidden";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  const reload = vi.fn();
  renderHook(() => useReloadAt(at, reload));
  vi.advanceTimersByTime(10 * 60_000);
  expect(reload).not.toHaveBeenCalled();
  visibility = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  expect(reload).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
});
