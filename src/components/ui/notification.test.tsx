// @vitest-environment jsdom
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { Notification } from "./notification";

const saved = "Gespeichert";
const other = "Gelöscht";
const dismiss = "Hinweis schließen";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const wait = (milliseconds: number) => act(() => vi.advanceTimersByTime(milliseconds));

/** The box around the message, which pauses the timer. */
const box = () => screen.getByText(saved).parentElement!;

describe("Notification", () => {
  it("has a live region before there is a message, and leaves the focus alone", () => {
    const onDismiss = vi.fn();
    const { rerender } = renderWithMessages(<Notification message={null} onDismiss={onDismiss} />);
    const region = screen.getByRole("status");

    rerender(<Notification message={saved} onDismiss={onDismiss} />);

    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toContain(saved);
    expect(document.activeElement).toBe(document.body);
  });

  it("can be dismissed", () => {
    const onDismiss = vi.fn();
    renderWithMessages(<Notification message={saved} onDismiss={onDismiss} />);

    fireEvent.click(screen.getByRole("button", { name: dismiss }));

    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("disappears after its duration", () => {
    const onDismiss = vi.fn();
    renderWithMessages(<Notification message={saved} onDismiss={onDismiss} duration={1000} />);

    wait(999);
    expect(onDismiss).not.toHaveBeenCalled();
    wait(1);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("stays when it is an error", () => {
    const onDismiss = vi.fn();
    renderWithMessages(<Notification message={saved} tone="error" onDismiss={onDismiss} />);

    wait(60_000);

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it.each([
    ["the pointer is over it", () => fireEvent.mouseEnter(box()), () => fireEvent.mouseLeave(box())],
    [
      "it has the focus",
      () => act(() => screen.getByRole("button").focus()),
      () => act(() => screen.getByRole("button").blur()),
    ],
  ])("pauses while %s", (_, pause, resume) => {
    const onDismiss = vi.fn();
    renderWithMessages(<Notification message={saved} onDismiss={onDismiss} duration={1000} />);

    wait(600);
    pause();
    wait(5000);
    expect(onDismiss).not.toHaveBeenCalled();
    resume();
    wait(399);
    expect(onDismiss).not.toHaveBeenCalled();
    wait(1);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("does not stay paused for the next message", () => {
    const onDismiss = vi.fn();
    const { rerender } = renderWithMessages(
      <Notification message={saved} onDismiss={onDismiss} duration={1000} />,
    );
    fireEvent.mouseEnter(box());

    rerender(<Notification message={other} onDismiss={onDismiss} duration={1000} />);
    wait(1000);

    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("gives the focus back when dismissed with the keyboard", () => {
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    renderWithMessages(<Notification message={saved} onDismiss={vi.fn()} />);
    const button = screen.getByRole("button", { name: dismiss });

    act(() => button.focus());
    fireEvent.click(button);

    expect(document.activeElement).toBe(field);
    field.remove();
  });
});
