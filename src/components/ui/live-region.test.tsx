// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LiveRegion } from "./live-region";
import { addOpenDialog } from "./open-dialogs";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const text = "Projekt verschoben";
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

it("speaks inside the open dialog, and does not repeat an old message in the next one", () => {
  const dialog = document.body.appendChild(document.createElement("dialog"));
  dialog.open = true;
  const { rerender } = render(<LiveRegion id={0} text="" />);
  let close = () => {};
  act(() => void (close = addOpenDialog(dialog)));

  rerender(<LiveRegion id={1} text={text} />);
  wait(200);
  expect(dialog.contains(screen.getByRole("status"))).toBe(true);
  expect(screen.getByRole("status").textContent).toBe(text);

  // Closed right after the change: still said, now by the page.
  act(() => close());
  wait(200);
  expect(dialog.contains(screen.getByRole("status"))).toBe(false);
  expect(screen.getByRole("status").textContent).toBe(text);

  wait(6000);
  act(() => void (close = addOpenDialog(dialog)));
  wait(200);
  expect(screen.getByRole("status").textContent).toBe("");

  // The same text again is a new message.
  rerender(<LiveRegion id={2} text={text} />);
  wait(200);
  expect(screen.getByRole("status").textContent).toBe(text);
  act(() => close());
  dialog.remove();
});
