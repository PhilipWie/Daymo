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
const shownHour = (element: Element) =>
  hourHeight(Number(element.closest<HTMLElement>("[data-zoom]")!.dataset.zoom));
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
const larger = () => screen.getByRole("button", { name: "Vergrößern" });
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
    expect(hoursAt(400)).toBeCloseTo(before, 5);
    fireEvent.click(smaller());
    fireEvent.click(smaller());
    expect(hoursAt(400)).toBeCloseTo(before, 5);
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

  it("zooms over the grid with Ctrl or Cmd, at the pointer", () => {
    show();
    const before = hoursAt(250);
    expect(wheel(axis(), { ctrlKey: true, deltaY: -100, clientY: 250 })).toBe(true);
    expect(size()).toBe(1);
    expect(hoursAt(250)).toBeCloseTo(before, 5);
    wheel(axis(), { metaKey: true, deltaY: 100, clientY: 250 });
    expect(size()).toBe(0);
  });

  it("adds up the small turns of a trackpad", () => {
    show();
    wheel(axis(), { ctrlKey: true, deltaY: -15 });
    wheel(axis(), { ctrlKey: true, deltaY: -15 });
    expect(size()).toBe(0);
    wheel(axis(), { ctrlKey: true, deltaY: -15 });
    expect(size()).toBe(1);
  });

  it("scrolls without Ctrl, and is the browser's outside the grid", () => {
    show();
    expect(wheel(axis(), { deltaY: -100 })).toBe(false);
    expect(wheel(larger(), { ctrlKey: true, deltaY: -100 })).toBe(false);
    expect(size()).toBe(0);
  });
});

describe("two fingers", () => {
  const fingers = (type: "touchStart" | "touchMove", apart: number, target: Element = axis()) =>
    fireEvent[type](target, {
      touches: [
        { clientX: 100, clientY: 250 - apart / 2, target },
        { clientX: 100, clientY: 250 + apart / 2, target },
      ],
    });

  it("zoom by how far they move apart, at their middle", () => {
    show();
    const before = hoursAt(250);
    act(() => void fingers("touchStart", 100));
    act(() => void fingers("touchMove", 185));
    expect(size()).toBe(2);
    expect(hoursAt(250)).toBeCloseTo(before, 5);
    act(() => void fingers("touchMove", 50));
    expect(size()).toBe(-2);
  });

  it("keep the browser from moving the page", () => {
    show();
    fingers("touchStart", 100);
    expect(fingers("touchMove", 105)).toBe(false);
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
    touch("touchMove", first!, 135);
    expect(size()).toBe(1);
    // Both targets hear of the same move.
    touch("touchMove", second!, 135);
    expect(size()).toBe(1);
    touch("touchEnd", first!, 135);
    touch("touchMove", second!, 300);
    expect(size()).toBe(1);
  });

  it("do nothing outside the grid", () => {
    show();
    fingers("touchStart", 100, larger());
    fingers("touchMove", 300, larger());
    expect(size()).toBe(0);
  });

  it("zoom with the gesture of Safari on a trackpad", () => {
    show();
    const gesture = (type: string, scale: number) => {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientY: 250 });
      act(() => void axis().dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(gesture("gesturestart", 1)).toBe(true);
    gesture("gesturechange", 1.4);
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
