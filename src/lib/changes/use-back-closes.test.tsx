// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { stayOnPage, useBackCloses } from "./use-back-closes";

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

it.each([
  // As the link of Next.js does for its own navigation.
  { how: "a link that leads on", cancel: (event: Event) => event.preventDefault(), entries: 0 },
  {
    how: "a click that is cancelled",
    cancel: (event: Event) =>
      stayOnPage({ nativeEvent: event, preventDefault: () => event.preventDefault() }),
    entries: 1,
  },
])("adds $entries entry after $how", ({ cancel, entries }) => {
  const push = vi.spyOn(window.history, "pushState");
  const link = document.body.appendChild(document.createElement("a"));
  link.href = "/elsewhere";
  link.addEventListener("click", cancel);
  const dialog = renderHook(({ open }) => useBackCloses(open, () => {}), {
    initialProps: { open: false },
  });
  act(() => link.click());
  dialog.rerender({ open: true });
  expect(push).toHaveBeenCalledTimes(entries);
  dialog.unmount();
  link.remove();
});
