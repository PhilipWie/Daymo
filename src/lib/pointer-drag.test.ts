// @vitest-environment jsdom
import { fireEvent } from "@testing-library/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LONG_PRESS, prepareTouchDrag, startPointerDrag } from "./pointer-drag";

let element: HTMLElement;
let calls: string[];
let cancels: (() => void)[];

beforeEach(() => {
  vi.useFakeTimers();
  element = document.body.appendChild(document.createElement("button"));
  calls = [];
  cancels = [];
});
afterEach(() => {
  for (const cancel of cancels) cancel();
  fireEvent.pointerDown(window);
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  document.body.replaceChildren();
});

function start(pointerType = "mouse", more = { longPress: true }, pointerId = 1) {
  const cancel = startPointerDrag(
    { button: 0, pointerId, pointerType, clientX: 10, clientY: 10 },
    {
      element,
      ...more,
      onStart: () => calls.push("start"),
      onMove: ({ x, y }) => calls.push(`move ${x} ${y}`),
      scroll: () => false,
      onEnd: (drop) => calls.push(drop ? "drop" : "cancel"),
    },
  );
  if (cancel) cancels.push(cancel);
  return cancel;
}
const move = (clientX: number, clientY: number, pointerId = 1) =>
  fireEvent.pointerMove(window, { pointerId, clientX, clientY });
const up = (pointerId = 1) => fireEvent.pointerUp(window, { pointerId, clientX: 10, clientY: 40 });
/** Whether a click still arrives. */
function clicks() {
  const heard = vi.fn();
  element.addEventListener("click", heard);
  fireEvent.click(element);
  element.removeEventListener("click", heard);
  return heard.mock.calls.length > 0;
}
/** Whether a finger that moves would still scroll the page. */
const scrolls = () => fireEvent.touchMove(window);

describe("a mouse", () => {
  it("drags from the threshold, and the click after it is swallowed once", () => {
    start();
    move(12, 12);
    expect(calls).toEqual([]);
    move(10, 30);
    up();
    expect(calls).toEqual(["start", "move 10 30", "move 10 40", "drop"]);
    expect(clicks()).toBe(false);
    expect(clicks()).toBe(true);
  });

  it("leaves a click a click", () => {
    start();
    move(12, 12);
    up();
    expect(calls).toEqual([]);
    expect(clicks()).toBe(true);
  });

  it("gives up on Escape, also the click of the later release, and keeps Escape from others", () => {
    start();
    move(10, 30);
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false);
    expect(calls.at(-1)).toBe("cancel");
    up();
    expect(clicks()).toBe(false);
    expect(calls.filter((call) => call === "drop")).toEqual([]);
  });

  it("gives up when the browser cancels the pointer or the page is left", () => {
    start();
    move(10, 30);
    fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(calls.at(-1)).toBe("cancel");
    start();
    move(10, 30);
    fireEvent(window, new Event("pagehide"));
    expect(calls.at(-1)).toBe("cancel");
  });

  it("gives up and cleans up when the element is gone", () => {
    start();
    move(10, 30);
    element.remove();
    vi.advanceTimersByTime(50);
    expect(calls.at(-1)).toBe("cancel");
    expect(document.body.classList.contains("select-none")).toBe(false);
    const count = calls.length;
    move(10, 60);
    up();
    expect(calls).toHaveLength(count);
  });

  it("ignores a second pointer", () => {
    start();
    expect(start("touch", { longPress: true }, 2)).toBeNull();
    move(10, 30);
    move(10, 90, 2);
    up(2);
    expect(calls).toEqual(["start", "move 10 30"]);
  });
});

describe("a finger", () => {
  it("drags only after a long press, and then stops the page from scrolling", () => {
    start("touch");
    expect(scrolls()).toBe(true);
    vi.advanceTimersByTime(LONG_PRESS);
    expect(calls).toEqual(["start"]);
    expect(scrolls()).toBe(false);
    expect(fireEvent.contextMenu(element)).toBe(false);
    move(10, 60);
    up();
    expect(calls).toEqual(["start", "move 10 60", "move 10 40", "drop"]);
    expect(scrolls()).toBe(true);
    expect(fireEvent.contextMenu(element)).toBe(true);
    expect(clicks()).toBe(false);
  });

  it("scrolls when it moves before the long press is over", () => {
    start("touch");
    move(10, 40);
    vi.advanceTimersByTime(LONG_PRESS);
    expect(calls).toEqual([]);
    expect(scrolls()).toBe(true);
  });

  it("is a tap when it is released early", () => {
    start("touch");
    up();
    vi.advanceTimersByTime(LONG_PRESS);
    expect(calls).toEqual([]);
    expect(clicks()).toBe(true);
  });

  it("drags at once without the long press, as on a handle", () => {
    start("touch", { longPress: false });
    move(10, 30);
    expect(calls).toEqual(["start", "move 10 30"]);
  });
});

it("does not let a pen scroll the page from the press on, without a long press", () => {
  start("pen");
  expect(scrolls()).toBe(false);
  move(10, 30);
  expect(calls[0]).toBe("start");
});

it("registers a listener before the touch, for Safari, and removes it", () => {
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  prepareTouchDrag()();
  expect(add).toHaveBeenCalledWith("touchmove", expect.any(Function), { passive: false });
  expect(remove).toHaveBeenCalledWith("touchmove", add.mock.calls[0]![1]);
});
