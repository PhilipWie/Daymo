// @vitest-environment jsdom
// Zooming on the calendar page. jsdom has no layout, so the grid is made up: it
// is 600 px high from 100 px on, and its axis starts 104 px below its top.
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setShortcut } from "@/features/quick-add/shortcut";
import { renderWithMessages } from "@/test/render";

import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { timed } from "./test-events";
import type { CalendarSnapshot, CalendarView as View } from "./types";
import { resetZoom, SAVE_AFTER, ZoomProvider } from "./use-zoom";
import { hourHeight } from "./zoom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/calendar",
}));
vi.mock("./api", () => ({ loadCalendar: vi.fn().mockResolvedValue({ status: "offline" }) }));
const openNew = vi.hoisted(() => vi.fn());
vi.mock("./calendar-provider", async (original) => {
  const real = await original<typeof import("./calendar-provider")>();
  return {
    ...real,
    useCalendarContext: () => {
      const context = real.useCalendarContext();
      return { ...context, events: { ...context.events, openNew } };
    },
  };
});
vi.mock("@/features/tasks/tasks-provider", () => ({
  useTasks: () => ({ pending: [], watch: () => () => {} }),
}));
vi.mock("@/components/changes/changes-provider", () => ({
  useParticipant: () => {},
  useHoldErrors: () => {},
  useDialogTurn: () => true,
  useChanges: () => ({ stamp: () => 1, quiet: () => {} }),
}));

// Thursday, 31 December 2026, 14:00 in Berlin.
const now = Date.parse("2026-12-31T13:00:00Z");
const fetched = vi.fn();
const scrolled = new WeakMap<Element, number>();
/** As the styles have it: what is set on the grid, else its step. */
const shownHour = (element: Element) => {
  const grid = element.closest<HTMLElement>("[data-zoom]")!;
  return parseFloat(grid.style.getPropertyValue("--hour")) || hourHeight(Number(grid.dataset.zoom));
};
const inline = () => scroller().style.getPropertyValue("--hour");
const run = (ms = 500) => act(() => void vi.advanceTimersByTime(ms));
const frame = () => act(() => void vi.advanceTimersToNextFrame());
const media = (reduced: boolean, wide = true) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced") ? reduced : wide,
  }));
const scroller = () => document.querySelector<HTMLElement>("[data-scrolls]")!;
const axis = () => document.querySelector<HTMLElement>("[data-axis]")!;
/** The time at a height of the window, in hours. */
const hoursAt = (y: number) => (y - axis().getBoundingClientRect().top) / shownHour(scroller());

beforeEach(() => {
  vi.useFakeTimers({ now });
  resetZoom();
  setShortcut(true);
  fetched.mockReset().mockRejectedValue(new TypeError("offline"));
  vi.stubGlobal("fetch", fetched);
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get() {
      return scrolled.get(this as Element) ?? 0;
    },
    set(value: number) {
      scrolled.set(this as Element, value);
    },
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.hasAttribute("data-hour") ? shownHour(this) : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.hasAttribute("data-axis")) {
      const top = 204 - scroller().scrollTop;
      return { top, height: 24 * shownHour(this) } as DOMRect;
    }
    return { top: 100, height: 600 } as DOMRect;
  });
});
afterEach(() => {
  delete (Element.prototype as { scrollTop?: number }).scrollTop;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  openNew.mockReset();
});

const snapshot: CalendarSnapshot = {
  readAt: now,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events: [timed("Kurz", "2026-12-31T09:00", "2026-12-31T09:30")],
  tasks: [],
};

const show = (zoom?: number, view: View = "day") =>
  renderWithMessages(
    <CalendarProvider>
      <ZoomProvider initial={zoom ?? 0}>
        <CalendarView
          snapshot={snapshot}
          address={{ view, date: "2026-12-31" }}
          followsToday={false}
          now={now}
        />
      </ZoomProvider>
    </CalendarProvider>,
  );

const size = () => Number(scroller().dataset.zoom);
/** The buttons are in the menu of the month, which stays open while they are used. */
const openMenu = () => {
  const month = screen.getByRole("button", { name: "Dezember" });
  if (month.getAttribute("aria-expanded") !== "true") fireEvent.click(month);
};
const larger = () => {
  openMenu();
  return screen.getByRole("button", { name: "Vergrößern" });
};
const smaller = () => screen.getByRole("button", { name: "Verkleinern" });
const entry = () => document.querySelector<HTMLElement>('[data-event="Kurz"]')!;
const key = (name: string, more: KeyboardEventInit = {}, target: Element | Window = window) =>
  act(() => void fireEvent.keyDown(target, { key: name, ...more }));

describe("the first render", () => {
  it("has the size of the cookie, with short entries high enough", () => {
    show(-3);
    expect(size()).toBe(-3);
    expect(entry().closest("li")!.style.height).toBe(`calc(${65 / 60} * var(--hour))`);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("labels every second hour in the smallest size, and all of them above", () => {
    show(-4);
    const labels = () => document.querySelectorAll("[data-hour] time").length;
    expect(document.querySelectorAll("[data-hour]")).toHaveLength(24);
    expect(labels()).toBe(12);
    fireEvent.click(larger());
    expect(labels()).toBe(24);
  });

  it("shows the time of a half hour where there is room", () => {
    show(2);
    expect(screen.getByText("09:00 – 09:30").className).toBe("");
  });

  it("opens one hour before now in every size", () => {
    show(3);
    expect(scroller().scrollTop).toBe(13 * 160);
  });
});

describe("the buttons", () => {
  it("zoom up to the ends, keep the focus and say the size", () => {
    show(2);
    larger().focus();
    fireEvent.click(larger());
    fireEvent.click(larger());
    expect(size()).toBe(3);
    expect(larger().getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(larger());
    expect(screen.getByText("Größe 8 von 8").getAttribute("aria-live")).toBe("polite");
    for (let step = 0; step < 9; step += 1) fireEvent.click(smaller());
    expect(size()).toBe(-4);
    expect(smaller().getAttribute("aria-disabled")).toBe("true");
  });

  it("are a named group, and name their keys only while these are on", () => {
    show();
    openMenu();
    expect(screen.getByRole("group", { name: "Größe der Stunden" }).contains(larger())).toBe(true);
    expect(larger().getAttribute("aria-keyshortcuts")).toBe("Plus");
    expect(smaller().getAttribute("aria-keyshortcuts")).toBe("-");
    act(() => setShortcut(false));
    expect(larger().hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(smaller().hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("put the size into the cookie at once", () => {
    const written = vi.spyOn(Document.prototype, "cookie", "set");
    show();
    fireEvent.click(larger());
    expect(written).toHaveBeenCalledExactlyOnceWith(
      "daymo-calendar-zoom=1; Path=/; Max-Age=31536000; SameSite=Lax",
    );
    expect(document.cookie).toContain("daymo-calendar-zoom=1");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("are not there for the month", () => {
    show(0, "month");
    openMenu();
    expect(screen.queryByRole("button", { name: "Vergrößern" })).toBeNull();
  });

  it("save the size once it has settled, and a failure is no error", async () => {
    show();
    fireEvent.click(larger());
    fireEvent.click(larger());
    expect(fetched).not.toHaveBeenCalled();
    await act(async () => void vi.advanceTimersByTime(SAVE_AFTER));
    expect(fetched).toHaveBeenCalledExactlyOnceWith(
      "/api/calendar/zoom",
      expect.objectContaining({ method: "POST", body: '{"zoom":2}' }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keep the time in the middle in its place", () => {
    show();
    const before = hoursAt(400);
    fireEvent.click(larger());
    frame();
    expect(hoursAt(400)).toBeCloseTo(before, 5);
    run();
    expect(hoursAt(400)).toBeCloseTo(before, 5);
    fireEvent.click(smaller());
    fireEvent.click(smaller());
    run();
    expect(hoursAt(400)).toBeCloseTo(before, 5);
  });

  it("slide to the step, and go on from where they are", () => {
    show();
    fireEvent.click(larger());
    expect(size()).toBe(1);
    expect(inline()).toBe("52px");
    frame();
    frame();
    const between = parseFloat(inline());
    expect(between).toBeGreaterThan(52);
    expect(between).toBeLessThan(76);
    fireEvent.click(larger());
    fireEvent.click(larger());
    expect(size()).toBe(3);
    expect(parseFloat(inline())).toBe(between);
    run();
    expect(inline()).toBe("");
    expect(screen.getByText("Größe 8 von 8")).toBeTruthy();
  });

  it("jump to the step with reduced motion", () => {
    media(true);
    show();
    const before = hoursAt(400);
    fireEvent.click(larger());
    expect(inline()).toBe("76px");
    expect(hoursAt(400)).toBeCloseTo(before, 5);
    frame();
    expect(inline()).toBe("");
  });

  it("keep the scrolling of the user during a slide", () => {
    show();
    fireEvent.click(larger());
    frame();
    scroller().scrollTop += 100;
    const moved = hoursAt(400);
    run();
    expect(hoursAt(400)).toBeCloseTo(moved, 5);
  });

  it("move a grid that is hidden only to the step", () => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(0);
    show();
    fireEvent.click(larger());
    expect(size()).toBe(1);
    expect(inline()).toBe("");
    frame();
    expect(inline()).toBe("");
  });

  it("end a slide when the window crosses to the heights of a phone", () => {
    media(false);
    show();
    fireEvent.click(larger());
    frame();
    media(false, false);
    act(() => void fireEvent(window, new Event("resize")));
    expect(inline()).toBe("");
  });

  it("leave nothing behind when the grid goes away during a slide", () => {
    const { unmount } = show();
    fireEvent.click(larger());
    const grid = scroller();
    unmount();
    run();
    expect(grid.style.getPropertyValue("--hour")).toBe("");
  });
});

describe("the keys", () => {
  it.each([
    ["+", 1, {}],
    ["+", 1, { shiftKey: true }],
    ["=", 1, {}],
    ["-", -1, {}],
  ])("zoom with %s", (name, step, more) => {
    show();
    key(name, more);
    expect(size()).toBe(step);
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }])(
    "leave the browser its own with %o",
    (more) => {
      show();
      key("+", more);
      key("-", more);
      expect(size()).toBe(0);
    },
  );

  it("do nothing while typing", () => {
    show();
    const input = document.body.appendChild(document.createElement("input"));
    key("+", {}, input);
    expect(size()).toBe(0);
    input.remove();
  });

  it("can be turned off with the other keys", () => {
    setShortcut(false);
    show();
    key("+");
    expect(size()).toBe(0);
  });
});

describe("the wheel", () => {
  const wheel = (target: Element, init: WheelEventInit) => {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
    act(() => void target.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const pinch = (deltaY: number, clientY = 250) =>
    wheel(axis(), { ctrlKey: true, deltaY, clientY });

  it("goes a whole step for each notch of a mouse, at the pointer", () => {
    show();
    const before = hoursAt(250);
    expect(pinch(-100)).toBe(true);
    expect(size()).toBe(1);
    pinch(-100);
    expect(size()).toBe(2);
    run();
    expect(hoursAt(250)).toBeCloseTo(before, 5);
    wheel(axis(), { metaKey: true, deltaY: 100, clientY: 250 });
    wheel(axis(), { ctrlKey: true, deltaMode: 1, deltaY: 1, clientY: 250 });
    expect(size()).toBe(0);
  });

  it("follows a trackpad without steps, and settles on the nearest one", async () => {
    const written = vi.spyOn(Document.prototype, "cookie", "set");
    show();
    const before = hoursAt(250);
    pinch(-10);
    pinch(-10);
    frame();
    expect(parseFloat(inline())).toBeCloseTo(52 * Math.exp(0.2), 5);
    expect(hoursAt(250)).toBeCloseTo(before, 5);
    pinch(-15);
    frame();
    expect(size()).toBe(0);
    expect(written).not.toHaveBeenCalled();
    // 52 times e^0.35 is 73.8, closest to 76.
    run(150);
    expect(size()).toBe(1);
    run();
    expect(inline()).toBe("");
    expect(hoursAt(250)).toBeCloseTo(before, 5);
    expect(written).toHaveBeenCalledTimes(1);
    await act(async () => void vi.advanceTimersByTime(SAVE_AFTER));
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("does not lose a notch to the small turns after it", () => {
    show();
    pinch(-100);
    frame();
    pinch(-5);
    run(1000);
    expect(size()).toBe(1);
    expect(inline()).toBe("");
  });

  it("moves a step for each slow notch, which is only a few pixels on a Mac", () => {
    show();
    for (const step of [1, 2]) {
      pinch(-4);
      run(1000);
      expect(size()).toBe(step);
    }
    pinch(4);
    run(1000);
    expect(size()).toBe(1);
    expect(inline()).toBe("");
  });

  it("stays at its size after a turn there and back, or hardly any", () => {
    show();
    pinch(-10);
    pinch(10);
    run(1000);
    pinch(-2);
    run(1000);
    expect(size()).toBe(0);
    expect(inline()).toBe("");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("moves one step for a notch in the middle of small turns", () => {
    show();
    pinch(-5);
    pinch(-100);
    run(1000);
    expect(size()).toBe(1);
  });

  it("stays between the smallest and the largest height", () => {
    show();
    for (let turn = 0; turn < 20; turn += 1) pinch(-30);
    frame();
    expect(inline()).toBe("160px");
  });

  it("keeps the size of a gesture that the grid does not outlive", () => {
    const { unmount } = show();
    pinch(-30);
    pinch(-15);
    unmount();
    expect(document.cookie).toContain("daymo-calendar-zoom=1");
  });

  it("does not zoom under a drag", () => {
    show();
    document.documentElement.setAttribute("data-dragging-entry", "");
    expect(pinch(-20)).toBe(true);
    pinch(-100);
    run();
    expect(size()).toBe(0);
    expect(inline()).toBe("");
    document.documentElement.removeAttribute("data-dragging-entry");
  });

  it("scrolls without Ctrl, and is the browser's outside the grid", () => {
    show();
    expect(wheel(axis(), { deltaY: -100 })).toBe(false);
    expect(wheel(larger(), { ctrlKey: true, deltaY: -100 })).toBe(false);
    expect(size()).toBe(0);
  });

  describe("at the ends", () => {
    const height = (value: number) =>
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(value);

    it("does not go on to the page", () => {
      height(1000);
      show();
      scroller().scrollTop = 400;
      expect(wheel(axis(), { deltaY: 100 })).toBe(true);
      expect(wheel(axis(), { deltaY: -100 })).toBe(false);
      scroller().scrollTop = 0;
      expect(wheel(axis(), { deltaY: -100 })).toBe(true);
      expect(wheel(axis(), { deltaY: 100 })).toBe(false);
    });

    it("also if all hours fit, but sideways it does", () => {
      height(600);
      show();
      scroller().scrollTop = 0;
      expect(wheel(axis(), { deltaY: 100 })).toBe(true);
      expect(wheel(axis(), { deltaY: -100 })).toBe(true);
      expect(wheel(axis(), { deltaX: 100, deltaY: 5 })).toBe(false);
      expect(wheel(axis(), { deltaX: -100 })).toBe(false);
      expect(wheel(axis(), { deltaY: 100, shiftKey: true })).toBe(false);
    });

    it("lets the list above the axis scroll first", () => {
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (
        this: Element,
      ) {
        return this.hasAttribute("data-above") ? 900 : 600;
      });
      show();
      scroller().scrollTop = 0;
      const list = document.querySelector("[data-above]")!;
      expect(wheel(list, { deltaY: 100 })).toBe(false);
      expect(wheel(list, { deltaY: -100 })).toBe(true);
    });
  });
});

describe("two fingers", () => {
  const fingers = (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    apart: number,
    target: Element = axis(),
    middle = 250,
  ) =>
    fireEvent[type](target, {
      touches:
        type === "touchEnd" || type === "touchCancel"
          ? []
          : [
              { clientX: 100, clientY: middle - apart / 2, target },
              { clientX: 100, clientY: middle + apart / 2, target },
            ],
    });

  it("zoom by how far they move apart, and keep the time between them", () => {
    show();
    const before = hoursAt(250);
    act(() => void fingers("touchStart", 100));
    act(() => void fingers("touchMove", 185));
    frame();
    expect(inline()).toBe(`${52 * 1.85}px`);
    expect(size()).toBe(0);
    act(() => void fingers("touchMove", 185, axis(), 300));
    frame();
    expect(hoursAt(300)).toBeCloseTo(before, 5);
    act(() => void fingers("touchEnd", 0));
    // 96 is closer to 112 than to 76.
    expect(size()).toBe(2);
    run();
    expect(inline()).toBe("");
    expect(hoursAt(300)).toBeCloseTo(before, 5);
  });

  it("settle when the touch is cancelled or a third finger comes", () => {
    show();
    fingers("touchStart", 100);
    fingers("touchMove", 150);
    act(() => void fingers("touchCancel", 0));
    expect(size()).toBe(1);
    run();
    fingers("touchStart", 100);
    fingers("touchMove", 150);
    const three = [1, 2, 3].map((y) => ({ clientX: y, clientY: y, target: axis() }));
    act(() => void fireEvent.touchStart(axis(), { touches: three }));
    expect(size()).toBe(2);
    run();
    expect(inline()).toBe("");
  });

  it("keep the browser from moving the page", () => {
    show();
    fingers("touchStart", 100);
    expect(fingers("touchMove", 105)).toBe(false);
    frame();
    expect(size()).toBe(0);
  });

  it("go on when what is under a finger leaves the page", () => {
    show();
    const [first, second] = [0, 1].map(() => axis().appendChild(document.createElement("span")));
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", on: Element, apart: number) =>
      act(
        () =>
          void fireEvent[type](on, {
            touches: [
              { clientX: 100, clientY: 250 - apart / 2, target: first },
              { clientX: 100, clientY: 250 + apart / 2, target: second },
            ].slice(type === "touchEnd" ? 1 : 0),
          }),
      );
    touch("touchStart", second!, 100);
    first!.remove();
    second!.remove();
    touch("touchMove", first!, 150);
    // Both targets hear of the same move.
    touch("touchMove", second!, 150);
    touch("touchEnd", first!, 150);
    expect(size()).toBe(1);
    touch("touchMove", second!, 300);
    run();
    expect(size()).toBe(1);
  });

  it("do nothing outside the grid", () => {
    show();
    fingers("touchStart", 100, larger());
    fingers("touchMove", 300, larger());
    run();
    expect(size()).toBe(0);
  });

  it("zoom with the gesture of Safari on a trackpad", () => {
    show();
    const gesture = (type: string, scale: number) => {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        scale,
        clientY: 250,
      });
      act(() => void axis().dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(gesture("gesturestart", 1)).toBe(true);
    gesture("gesturechange", 1.4);
    frame();
    expect(parseFloat(inline())).toBeCloseTo(72.8, 5);
    gesture("gestureend", 1.4);
    expect(size()).toBe(1);
  });
});

describe("a free place", () => {
  it.each([-3, 3])("starts at the half hour under the pointer in size %i", (zoom) => {
    show(zoom);
    const y = axis().getBoundingClientRect().top + 10.75 * hourHeight(zoom);
    const at = { bubbles: true, clientX: 10, clientY: y, button: 0 };
    fireEvent(axis(), new MouseEvent("pointerdown", at));
    fireEvent(axis(), new MouseEvent("click", at));
    expect(openNew).toHaveBeenCalledWith({ day: "2026-12-31", minute: 630 });
  });
});
