// @vitest-environment jsdom
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { Notification } from "./notification";

const text = "Gespeichert";
const saved = { id: 1, text };
const again = { id: 2, text };
const dismiss = "Hinweis schließen";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const wait = (milliseconds: number) => act(() => vi.advanceTimersByTime(milliseconds));

/** The message on screen, not the copy for screen readers. */
const visible = () => screen.getByText(text, { selector: ":not([role])" });

/** The box around the message, which pauses the timer. */
const box = () => visible().parentElement!;

describe("Notification", () => {
  it("has a live region before there is a message, and leaves the focus alone", () => {
    const onDismiss = vi.fn();
    const { rerender } = renderWithMessages(<Notification message={null} onDismiss={onDismiss} />);
    const region = screen.getByRole("status");

    rerender(<Notification message={saved} onDismiss={onDismiss} />);

    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("");
    wait(100);
    expect(region.textContent).toBe(text);
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps what gets the focus out from under it", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly measure: () => void) {}
        observe = () => this.measure();
        disconnect = () => {};
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(80);
    const space = () => document.documentElement.style.getPropertyValue("--message-space");
    const { unmount } = renderWithMessages(<Notification message={saved} onDismiss={vi.fn()} />);

    expect(space()).toBe("96px");
    unmount();
    expect(space()).toBe("");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

  it("announces the same text again and restarts the timer", () => {
    const onDismiss = vi.fn();
    const { rerender } = renderWithMessages(
      <Notification message={saved} onDismiss={onDismiss} duration={1000} />,
    );
    wait(900);

    rerender(<Notification message={again} onDismiss={onDismiss} duration={1000} />);

    expect(screen.getByRole("status").textContent).toBe("");
    wait(100);
    expect(screen.getByRole("status").textContent).toBe(text);
    wait(899);
    expect(onDismiss).not.toHaveBeenCalled();
    wait(1);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("keeps the focused button when a new message arrives", () => {
    const { rerender } = renderWithMessages(<Notification message={saved} onDismiss={vi.fn()} />);
    const button = screen.getByRole("button", { name: dismiss });
    act(() => button.focus());

    rerender(<Notification message={again} onDismiss={vi.fn()} />);

    expect(screen.getByRole("button", { name: dismiss })).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  it("stays paused when the window loses the focus", () => {
    const onDismiss = vi.fn();
    renderWithMessages(<Notification message={saved} onDismiss={onDismiss} duration={1000} />);
    const button = screen.getByRole("button", { name: dismiss });
    act(() => button.focus());

    // The window blurs: the event fires, but the element stays the active one.
    fireEvent.focusOut(button);
    wait(5000);

    expect(document.activeElement).toBe(button);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("remembers where the focus came from after the window had it", () => {
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    renderWithMessages(<Notification message={saved} onDismiss={vi.fn()} />);
    const button = screen.getByRole("button", { name: dismiss });
    act(() => button.focus());

    // Coming back to the window focuses the button again, from nowhere.
    fireEvent.focusOut(button);
    fireEvent.focusIn(button);
    fireEvent.click(button);

    expect(document.activeElement).toBe(field);
    field.remove();
  });

  it("does not stay paused for the next message", () => {
    const onDismiss = vi.fn();
    const { rerender } = renderWithMessages(
      <Notification message={saved} onDismiss={onDismiss} duration={1000} />,
    );
    fireEvent.mouseEnter(box());

    rerender(<Notification message={null} onDismiss={onDismiss} />);
    rerender(<Notification message={again} onDismiss={onDismiss} duration={1000} />);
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
