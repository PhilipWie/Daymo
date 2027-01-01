// @vitest-environment jsdom
// The calendar of a phone: the menu of the month, the strip, three days and swiping.
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { loadRange } from "./address";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { allDay, dueTask, timed } from "./test-events";
import type { CalendarSnapshot, CalendarView as View } from "./types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn().mockResolvedValue({ status: "signed_out" }) }));
const openQuickAdd = vi.hoisted(() => vi.fn());
vi.mock("@/features/tasks/tasks-provider", () => ({
  useTasks: () => ({ pending: [], watch: () => () => {}, openQuickAdd }),
}));
vi.mock("@/components/changes/changes-provider", () => ({
  useParticipant: () => {},
  useHoldErrors: () => {},
  useDialogTurn: () => true,
  useChanges: () => ({ stamp: () => 1, quiet: () => {} }),
}));
const planTask = vi.hoisted(() => vi.fn());
vi.mock("@/features/planning/planning-provider", async (original) => {
  const actual = await original<typeof import("@/features/planning/planning-provider")>();
  return { ...actual, usePlanning: () => ({ ...actual.usePlanning(), planTask }) };
});

/** The addresses that were gone to. A dialog pushes without one. */
const pushed = vi.fn();

// Thursday, 31 December 2026, 14:00 in Berlin.
const now = Date.parse("2026-12-31T13:00:00Z");

beforeEach(() => {
  vi.spyOn(window.history, "pushState").mockImplementation((_state, _title, url) => {
    if (url) pushed(url);
  });
  vi.useFakeTimers({ now });
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  // A phone.
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(window.history, "back").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  document.documentElement.removeAttribute("data-dragging-entry");
});

const task = {
  id: "t1",
  title: "Bericht",
  priority: "none" as const,
  version: 1,
  dueDate: null,
  dueTime: null,
  estimateMinutes: null,
  projectId: null,
  projectName: null,
  projectColor: null,
};

const snapshot = (more: Partial<CalendarSnapshot> = {}): CalendarSnapshot => ({
  readAt: now,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events: [],
  tasks: [],
  unplanned: { tasks: [task], total: 1 },
  ...more,
});

const page = (view: View | null, date = "2026-12-31", data = snapshot()) => (
  <CalendarProvider>
    <CalendarView snapshot={{ ...data, ...loadRange({ view, date }) }} address={{ view, date }} followsToday={false} now={now} />
  </CalendarProvider>
);
const show = (...args: Parameters<typeof page>) => renderWithMessages(page(...args));

const monthButton = (name = "Dezember") => screen.getByRole("button", { name });
const menu = () => within(screen.getByRole("group", { name: "Ansicht und Termine" }));
const openMenu = () => fireEvent.click(monthButton());
const isOpen = () => monthButton().getAttribute("aria-expanded") === "true";
const href = (name: string) => menu().getByRole("link", { name }).getAttribute("href");

describe("the header of a phone", () => {
  it("has the month in the heading, with the year only if it is another one", () => {
    const view = show("day");
    const heading = screen.getByRole("heading", { level: 1 });
    expect(within(heading).getByRole("button", { name: "Dezember" })).toBeTruthy();
    view.rerender(page("day", "2027-01-01"));
    expect(monthButton("Januar 2027")).toBeTruthy();
  });

  it("opens a menu with the views, of which the present one is marked", () => {
    show("3days");
    const button = monthButton();
    expect(isOpen()).toBe(false);
    expect(screen.queryByRole("group", { name: "Ansicht und Termine" })).toBeNull();
    openMenu();
    expect(isOpen()).toBe(true);
    expect(button.getAttribute("aria-controls")).toBe(
      screen.getByRole("group", { name: "Ansicht und Termine" }).id,
    );
    expect(href("1 Tag")).toBe("/calendar?view=day&date=2026-12-31");
    expect(href("3 Tage")).toBe("/calendar?view=3days&date=2026-12-31");
    expect(href("Monat")).toBe("/calendar?view=month&date=2026-12-31");
    const present = menu().getByRole("link", { name: "3 Tage" });
    expect(present.getAttribute("aria-current")).toBe("page");
    expect(present.querySelector("svg")).not.toBeNull();
    expect(menu().getByRole("link", { name: "1 Tag" }).querySelector("svg")).toBeNull();
  });

  it("marks the day without a view", () => {
    show(null);
    openMenu();
    expect(menu().getByRole("link", { name: "1 Tag" }).getAttribute("aria-current")).toBe("page");
  });

  it("steps by a week in the days and by a month in the month, and goes to today", () => {
    const view = show("3days", "2026-12-20");
    openMenu();
    expect(href("Vorige Woche")).toBe("/calendar?view=3days&date=2026-12-13");
    expect(href("Nächste Woche")).toBe("/calendar?view=3days&date=2026-12-27");
    expect(href("Heute")).toBe("/calendar?view=3days");
    view.unmount();

    show("month", "2026-12-20");
    openMenu();
    expect(href("Voriger Monat")).toBe("/calendar?view=month&date=2026-11-20");
    expect(href("Nächster Monat")).toBe("/calendar?view=month&date=2027-01-20");
  });

  it("closes on Escape, and gives the focus back to its button", () => {
    show("day");
    openMenu();
    menu().getByRole("link", { name: "Monat" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(monthButton());
  });

  it("closes on a press outside, when the focus leaves and when something is chosen", () => {
    const view = show("day");
    openMenu();
    fireEvent.click(view.container.querySelector("[data-menu-backdrop]")!);
    expect(isOpen()).toBe(false);

    openMenu();
    act(() => menu().getByRole("link", { name: "Monat" }).focus());
    expect(isOpen()).toBe(true);
    act(() => screen.getByRole("button", { name: "Neuer Eintrag" }).focus());
    expect(isOpen()).toBe(false);

    openMenu();
    fireEvent.click(menu().getByRole("link", { name: "Heute" }));
    expect(isOpen()).toBe(false);
  });

  it("opens quick add", () => {
    show("day");
    openMenu();
    fireEvent.click(menu().getByRole("button", { name: "Schnell erfassen" }));
    expect(openQuickAdd).toHaveBeenCalledWith(null);
    expect(isOpen()).toBe(false);
  });

  it("plans a task from a sheet, on the chosen day", () => {
    const view = show("3days", "2027-01-05");
    // The list beside the grid is for wide screens, and closed at first.
    expect(view.container.querySelector("[data-unplanned]")).toBeNull();
    const toggle = screen.getByRole("button", { name: /Liste ein- oder ausblenden/ });
    expect(toggle.className).toContain("max-md:hidden");
    fireEvent.click(monthButton("Januar 2027"));
    fireEvent.click(menu().getByRole("button", { name: "Noch nicht eingeplant 1" }));
    const sheet = screen.getByRole("dialog", { name: "Noch nicht eingeplant" });
    expect(within(sheet).queryByText(/Zieh/)).toBeNull();
    expect(sheet.querySelector("[data-unplanned]")).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: /Bericht/ }));
    expect(planTask).toHaveBeenCalledWith(task, "Europe/Berlin", { day: "2027-01-05" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(monthButton("Januar 2027"));
  });

  it("leaves the entry out without such a list", () => {
    show("day", "2026-12-31", snapshot({ unplanned: undefined }));
    openMenu();
    expect(menu().queryByRole("button", { name: /Noch nicht/ })).toBeNull();
  });
});

describe("the strip of the week", () => {
  const strip = () => within(screen.getByRole("navigation", { name: "Tage der Woche" }));
  const marked = () =>
    strip()
      .getAllByRole("link")
      .filter((link) => link.className.includes("bg-accent-soft"))
      .map((link) => link.getAttribute("href"));

  it("marks one day, and three as one band with two round ends", () => {
    const view = show("day", "2026-12-30");
    expect(marked()).toEqual(["/calendar?view=day&date=2026-12-30"]);
    view.rerender(page("3days", "2026-12-30"));
    const links = strip().getAllByRole("link");
    expect(links).toHaveLength(7);
    expect(marked()).toHaveLength(3);
    expect(links[2]!.className).toContain("rounded-l-card");
    expect(links[3]!.className).not.toMatch(/rounded/);
    expect(links[4]!.className).toContain("rounded-r-card");
    expect(links[2]!.getAttribute("aria-current")).toBe("date");
    expect(links[3]!.getAttribute("aria-current")).toBeNull();
  });

  it("ends the band at Sunday", () => {
    show("3days", "2027-01-02");
    const links = strip().getAllByRole("link");
    expect(marked()).toHaveLength(2);
    expect(links[6]!.className).toContain("rounded-r-card");
  });

  it("says which days are shown and which is today, and draws a line below today", () => {
    show("3days", "2026-12-30");
    expect(
      strip().getByRole("link", { name: /Donnerstag, 31. Dezember, Heute, angezeigt/ }),
    ).toBeTruthy();
    expect(strip().getByRole("link", { name: /^Montag, 28. Dezember(?!, angezeigt)/ })).toBeTruthy();
    const lines = screen.getByRole("navigation", { name: "Tage der Woche" });
    const today = lines.querySelectorAll("[data-today]");
    expect(today).toHaveLength(1);
    expect(today[0]!.className).toContain("border-current");
  });
});

describe("three days", () => {
  const data = snapshot({
    events: [
      timed("Lang", "2027-01-01T09:00", "2027-01-01T11:00"),
      allDay("Silvester", "2026-12-31"),
    ],
  });

  it("is a grid of three days that fits a phone", () => {
    const view = show("3days", "2026-12-31", data);
    const days = ["Donnerstag, 31. Dezember, Heute", "Freitag, 1. Januar", "Samstag, 2. Januar"];
    for (const name of days) expect(screen.getByRole("region", { name })).toBeTruthy();
    expect(screen.getAllByRole("region")).toHaveLength(3);
    const grid = view.container.querySelector("[data-scrolls] > div")!;
    expect(grid.className).toContain("repeat(3,");
    expect(grid.className).not.toContain("min-w-");
  });
});

function touch(target: Element, from: number, to: number, fingers = 1) {
  const at = (clientX: number) => ({ clientX, clientY: 300 });
  const touches = Array.from({ length: fingers }, () => at(from));
  fireEvent.touchStart(target, { touches, changedTouches: [at(from)] });
  fireEvent.touchMove(target, { touches, changedTouches: [at(to)] });
  fireEvent.touchEnd(target, { touches: [], changedTouches: [at(to)] });
}

describe("the month of a phone", () => {
  const month = () => document.querySelector<HTMLElement>("[data-phone-month]")!;
  const day = (name: RegExp) => within(month()).getByRole("link", { name });
  const texts = (link: HTMLElement) =>
    [...link.querySelectorAll("[data-entry]")].map((entry) => entry.textContent);

  const data = snapshot({
    events: [
      timed("Zahnarzt", "2026-12-08T09:00", "2026-12-08T10:00"),
      allDay("Silvester", "2026-12-31"),
      timed("Früh", "2026-12-31T09:00", "2026-12-31T10:00"),
      timed("Spät", "2026-12-31T18:00", "2026-12-31T19:00"),
    ],
    tasks: [{ ...dueTask("Müll", "2026-12-08"), projectColor: "#a8601a" }],
  });

  it("has one link to each day, which says how many entries it has", () => {
    show("month", "2026-12-31", data);
    expect(within(month()).getAllByRole("link")).toHaveLength(5 * 7);
    expect(within(month()).queryByRole("button")).toBeNull();
    const eighth = day(/^Dienstag, 8. Dezember, 2 Einträge$/);
    expect(eighth.getAttribute("href")).toBe("/calendar?view=day&date=2026-12-08");
    expect(eighth.firstElementChild!.getAttribute("aria-hidden")).toBe("true");
    expect(day(/^Mittwoch, 9. Dezember, keine Einträge$/).querySelector("[data-entry]")).toBeNull();
  });

  it("shows the entries in the colour of their project or of their kind", () => {
    show("month", "2026-12-31", data);
    const blocks = [...day(/^Dienstag, 8. Dezember/).querySelectorAll("[data-entry]")];
    expect(blocks.map((block) => block.textContent)).toEqual(["Zahnarzt", "Müll"]);
    expect(blocks[0]!.className).toContain("bg-accent-soft");
    expect(blocks[1]!.className).toContain("bg-project-orange-soft");
    expect(blocks[0]!.querySelector("svg")).toBeNull();
  });

  it("counts what does not fit", () => {
    show("month", "2026-12-31", data);
    const last = day(/^Donnerstag, 31. Dezember, 3 Einträge$/);
    expect(texts(last)).toEqual(["Silvester"]);
    expect(within(last).getByText("+2")).toBeTruthy();
  });

  it("gives the entries the lines of a higher week", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(101);
    show("month", "2026-12-31", data);
    const lines = (link: HTMLElement) =>
      [...link.querySelectorAll("[data-entry] > span")].map((text) => text.className.split(" ")[0]);
    // 100 px are 6.25 rem.
    expect(lines(day(/^Dienstag, 8. Dezember/))).toEqual(["line-clamp-3", "line-clamp-2"]);
    expect(lines(day(/^Donnerstag, 31. Dezember/))).toEqual([
      "line-clamp-2",
      "line-clamp-2",
      // One line, which ends with "…".
      "block",
    ]);
  });

  it("measures again when the height changes, and not while it is hidden", () => {
    let resized = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(101);
    show("month", "2026-12-31", data);
    const entries = () =>
      day(/^Donnerstag, 31. Dezember/).querySelectorAll("[data-entry]").length;
    expect(entries()).toBe(3);
    height.mockReturnValue(0);
    act(() => resized());
    expect(entries()).toBe(3);
    height.mockReturnValue(49);
    act(() => resized());
    expect(entries()).toBe(1);
  });

  it("marks today, and has quieter numbers for other months", () => {
    show("month", "2026-12-31", data);
    const today = day(/^Donnerstag, 31. Dezember/);
    expect(today.getAttribute("aria-current")).toBe("date");
    expect(today.querySelector("[data-number]")!.className).toContain("bg-accent ");
    const next = day(/^Freitag, 1. Januar/);
    expect(next.getAttribute("aria-current")).toBeNull();
    expect(next.querySelector("[data-number]")!.className).toContain("text-muted");
  });

  it.each([
    ["2027-02-10", 4],
    ["2026-12-10", 5],
    ["2026-08-10", 6],
  ])("has the weeks of %s", (date, weeks) => {
    show("month", date);
    expect(month().querySelectorAll("[data-week]")).toHaveLength(weeks);
    expect(within(month()).getAllByRole("link")).toHaveLength(weeks * 7);
  });

  it("goes on to the next and previous month by a swipe", () => {
    show("month", "2026-12-15");
    expect(month().hasAttribute("data-swipes")).toBe(true);
    touch(month(), 300, 100);
    expect(pushed).toHaveBeenLastCalledWith("/calendar?view=month&date=2027-01-15");
    touch(month(), 100, 300);
    expect(pushed).toHaveBeenLastCalledWith("/calendar?view=month&date=2026-12-15");
  });

  it("does not go past the last day", () => {
    show("month", "2999-12-31");
    touch(month(), 300, 100);
    expect(pushed).not.toHaveBeenCalled();
  });
});

describe("swiping", () => {
  const grid = () => screen.getByRole("group", { name: "Zeitplan" });

  it("goes on by the days of the view, and by a week on the strip", () => {
    const view = show("3days");
    touch(grid(), 300, 100);
    expect(pushed).toHaveBeenLastCalledWith("/calendar?view=3days&date=2027-01-03");
    view.unmount();

    show("day");
    touch(grid(), 100, 300);
    expect(pushed).toHaveBeenLastCalledWith("/calendar?view=day&date=2026-12-30");
    touch(screen.getByRole("navigation", { name: "Tage der Woche" }), 300, 100);
    // On from the day asked for last.
    expect(pushed).toHaveBeenLastCalledWith("/calendar?view=day&date=2027-01-06");
    expect(pushed).toHaveBeenCalledTimes(3);
  });

  it("lets the browser scroll only up and down where a swipe works", () => {
    show("day");
    expect(grid().hasAttribute("data-swipes")).toBe(true);
  });

  it("leaves the movement to the browser while the page is enlarged", () => {
    vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { scale: 2 }));
    show("day");
    expect(grid().hasAttribute("data-swipes")).toBe(false);
    touch(grid(), 300, 100);
    expect(pushed).not.toHaveBeenCalled();
  });

  it("does not open what is under the finger on release", () => {
    show("day", "2026-12-31", snapshot({ events: [timed("A", "2026-12-31T09:00", "2026-12-31T10:00")] }));
    const entry = screen.getAllByRole("button", { name: /^A/ })[0]!;
    touch(entry, 300, 100);
    fireEvent.click(entry);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pushed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["with two fingers", () => {}, 2, "2026-12-31"],
    ["while an entry is dragged", () => document.documentElement.setAttribute("data-dragging-entry", ""), 1, "2026-12-31"],
    ["past the last day", () => {}, 1, "2999-12-31"],
    ["on a wide screen", () => vi.stubGlobal("matchMedia", () => ({ matches: true })), 1, "2026-12-31"],
  ])("does nothing %s", (_, prepare, fingers, date) => {
    show("day", date);
    prepare();
    touch(grid(), 300, 100, fingers);
    expect(pushed).not.toHaveBeenCalled();
  });

  it("does not work in the week", () => {
    show("week");
    touch(grid(), 300, 100);
    expect(pushed).not.toHaveBeenCalled();
  });
});
