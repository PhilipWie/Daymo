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

function start(pointerType = "mouse", more = { longPress: true }, pointerId = 1, isPrimary = true) {
  const cancel = startPointerDrag(
    { button: 0, pointerId, pointerType, isPrimary, clientX: 10, clientY: 10 },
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
  fireEvent.pointerMove(window, { pointerId, buttons: 1, clientX, clientY });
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

describe("a second finger", () => {
  it("is ignored where a finger has to rest", () => {
    expect(start("touch", { longPress: true }, 2, false)).toBeNull();
  });

  it("drags where it need not, as in the order of the tasks", () => {
    expect(start("touch", { longPress: false }, 2, false)).not.toBeNull();
    move(10, 30, 2);
    up(2);
    expect(calls.at(-1)).toBe("drop");
  });
});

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

describe("a lost release", () => {
  it("is noticed by a move without a button", () => {
    start();
    move(10, 30);
    fireEvent.pointerMove(window, { pointerId: 1, buttons: 0, clientX: 10, clientY: 60 });
    expect(calls).toEqual(["start", "move 10 30", "cancel"]);
  });

  it("does not start with ctrl", () => {
    const press = { button: 0, ctrlKey: true, pointerId: 1, clientX: 10, clientY: 10 };
    const none = () => {};
    const handlers = { element, onStart: none, onMove: none, scroll: () => false, onEnd: none };
    expect(startPointerDrag(press, handlers)).toBeNull();
  });

  it("gives up on the context menu of a mouse, and the next click counts", () => {
    start();
    move(10, 30);
    expect(fireEvent.contextMenu(element)).toBe(true);
    expect(calls.at(-1)).toBe("cancel");
    fireEvent.pointerDown(window, { pointerId: 1 });
    up();
    expect(clicks()).toBe(true);
  });
});

it("follows a scroll under a resting pointer, only while dragging", () => {
  start();
  fireEvent.scroll(element);
  expect(calls).toEqual([]);
  move(10, 30);
  fireEvent.scroll(element);
  expect(calls).toEqual(["start", "move 10 30", "move 10 30"]);
  up();
  const count = calls.length;
  fireEvent.scroll(element);
  expect(calls).toHaveLength(count);
});

it("starts where the finger is after the long press", () => {
  const starts: unknown[] = [];
  const press = { button: 0, pointerId: 1, pointerType: "touch", clientX: 10, clientY: 10 };
  const none = () => {};
  cancels.push(
    startPointerDrag(press, {
      element,
      longPress: true,
      onStart: (point) => starts.push(point),
      onMove: none,
      scroll: () => false,
      onEnd: none,
    })!,
  );
  move(14, 16);
  vi.advanceTimersByTime(LONG_PRESS);
  expect(starts).toEqual([{ x: 14, y: 16 }]);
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
