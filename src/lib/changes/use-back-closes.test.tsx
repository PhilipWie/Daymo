// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useBackCloses } from "./use-back-closes";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("is not stuck after a step back that never arrives", () => {
  vi.useFakeTimers();
  const push = vi.spyOn(window.history, "pushState");
  vi.spyOn(window.history, "back").mockImplementation(() => {});
  const back = vi.fn();
  const first = renderHook(({ open }) => useBackCloses(open, back), {
    initialProps: { open: true },
  });
  first.rerender({ open: false });
  renderHook(() => useBackCloses(true, back));
  expect(push).toHaveBeenCalledTimes(1);

  act(() => vi.advanceTimersByTime(2_000));
  expect(push).toHaveBeenCalledTimes(2);
  first.rerender({ open: true });
  expect(push).toHaveBeenCalledTimes(3);
  expect(back).not.toHaveBeenCalled();
});
