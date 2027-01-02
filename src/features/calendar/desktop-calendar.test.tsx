// @vitest-environment jsdom
// The calendar of a computer: the menu, the steps and the list beside the grid.
// jsdom applies no styles, so what a width hides is checked by its class.
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { loadRange } from "./address";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { dueTask } from "./test-events";
import type { CalendarSnapshot, CalendarView as View } from "./types";
import { resetZoom, ZoomProvider } from "./use-zoom";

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

// Thursday, 31 December 2026, 14:00 in Berlin.
const now = Date.parse("2026-12-31T13:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ now });
  resetZoom();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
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
    <ZoomProvider initial={0}>
      <CalendarView snapshot={{ ...data, ...loadRange({ view, date }) }} address={{ view, date }} followsToday={false} now={now} />
    </ZoomProvider>
  </CalendarProvider>
);
const show = (...args: Parameters<typeof page>) => renderWithMessages(page(...args));

const month = () => screen.getByRole("button", { name: "Dezember" });
const menu = () => within(screen.getByRole("group", { name: "Ansicht und Termine" }));
const openMenu = () => fireEvent.click(month());
const toggle = () => screen.getByRole("button", { name: /Liste ein- oder ausblenden/ });
const column = () => document.getElementById(toggle().getAttribute("aria-controls")!)!;
const grid = () => document.querySelector<HTMLElement>("[data-scrolls]")!;
const entryOf = (name: string) => menu().getByRole("link", { name }).closest("li")!.className;
/** The entries of the menu that are marked and that a wide screen has. */
const markedWide = () =>
  menu()
    .queryAllByRole("link", { current: "page" })
    .filter((link) => !link.closest("li")!.className.split(" ").includes("md:hidden"))
    .map((link) => link.textContent);
const markedPhone = () =>
  menu()
    .queryAllByRole("link", { current: "page" })
    .filter((link) => !link.closest("li")!.className.split(" ").includes("max-md:hidden"))
    .map((link) => link.textContent);

it("gives the focus back to the month when a key leads elsewhere with the menu open", () => {
  const { rerender } = show("week");
  openMenu();
  act(() => menu().getByRole("link", { name: "Monat" }).focus());
  rerender(page("week", "2026-12-24"));
  expect(screen.queryByRole("group", { name: "Ansicht und Termine" })).toBeNull();
  expect(document.activeElement).toBe(month());
});

describe("the header of a computer", () => {
  it("has the month in the heading, the days for a screen reader and one plus", () => {
    show("week");
    const heading = screen.getByRole("heading", { level: 1 });
    expect(within(heading).getByRole("button", { name: "Dezember" })).toBe(month());
    const days = within(heading).getByText("28. Dez. – 3. Jan. 2027");
    expect(days.className).toContain("sr-only");
    expect(screen.getByRole("button", { name: "Neuer Eintrag" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Schnell erfassen" })).toBeNull();
  });

  it.each([
    ["day", "Voriger Tag", "Nächster Tag", "2026-12-30", "2027-01-01"],
    ["3days", "Vorige 3 Tage", "Nächste 3 Tage", "2026-12-28", "2027-01-03"],
    ["week", "Vorige Woche", "Nächste Woche", "2026-12-24", "2027-01-07"],
    ["month", "Voriger Monat", "Nächster Monat", "2026-11-30", "2027-01-31"],
  ] as const)("steps in the %s, beside the month", (view, previous, next, before, after) => {
    show(view);
    const link = (name: string) => screen.getByRole("link", { name });
    expect(link(previous).getAttribute("href")).toBe(`/calendar?view=${view}&date=${before}`);
    expect(link(next).getAttribute("href")).toBe(`/calendar?view=${view}&date=${after}`);
    expect(link(next).parentElement!.className).toContain("max-md:hidden");
    expect(screen.getByRole("heading", { level: 1 }).contains(link(next))).toBe(false);
  });
});

describe("the menu on a computer", () => {
  it("follows its button, so that the focus goes into it", () => {
    show("week");
    openMenu();
    const panel = screen.getByRole("group", { name: "Ansicht und Termine" });
    // The menu of a phone has steps of the same name.
    const step = screen
      .getAllByRole("link", { name: "Vorige Woche" })
      .find((link) => !panel.contains(link))!;
    expect(panel.compareDocumentPosition(month()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(panel.compareDocumentPosition(step) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("offers day, week and month, today and quick add", () => {
    show("week");
    openMenu();
    for (const name of ["Tag", "Woche"]) expect(entryOf(name)).toBe("max-md:hidden");
    expect(entryOf("Monat")).toBe("");
    for (const name of ["1 Tag", "3 Tage"]) expect(entryOf(name)).toBe("md:hidden");
    expect(menu().getByRole("link", { name: "Tag" }).getAttribute("href")).toBe(
      "/calendar?view=day&date=2026-12-31",
    );
    expect(menu().getByRole("link", { name: "Heute" })).toBeTruthy();
    // The header has it.
    const unplanned = menu().getByRole("button", { name: "Noch nicht eingeplant 1" });
    expect(unplanned.closest("li")!.className).toBe("md:hidden");
    fireEvent.click(menu().getByRole("button", { name: "Schnell erfassen" }));
    expect(openQuickAdd).toHaveBeenCalledWith(null);
  });

  it.each([
    [null, ["Woche"], ["1 Tag"]],
    ["day", ["Tag"], ["1 Tag"]],
    ["3days", [], ["3 Tage"]],
    ["week", ["Woche"], []],
    ["month", ["Monat"], ["Monat"]],
  ] as const)("marks the view of %s at both widths", (view, wide, phone) => {
    show(view);
    openMenu();
    expect(markedWide()).toEqual(wide);
    expect(markedPhone()).toEqual(phone);
  });

  it("zooms and goes back to the first size, and stays open", () => {
    show("week");
    openMenu();
    const button = (name: string) => menu().getByRole("button", { name });
    expect(button("Originalgröße").getAttribute("aria-disabled")).toBe("true");
    button("Vergrößern").focus();
    fireEvent.click(button("Vergrößern"));
    fireEvent.click(button("Vergrößern"));
    expect(grid().dataset.zoom).toBe("2");
    fireEvent.click(button("Verkleinern"));
    expect(grid().dataset.zoom).toBe("1");
    fireEvent.click(button("Originalgröße"));
    expect(grid().dataset.zoom).toBe("0");
    expect(month().getAttribute("aria-expanded")).toBe("true");
  });

  it("has no zoom in the month", () => {
    show("month");
    openMenu();
    expect(menu().queryByRole("group", { name: "Größe der Stunden" })).toBeNull();
  });
});

describe("the list beside the grid", () => {
  it("opens and closes with the button in the header", () => {
    show("week");
    expect(toggle().textContent).toBe("1 nicht eingeplant, Liste ein- oder ausblenden");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(column().hidden).toBe(true);
    expect(column().textContent).toBe("");
    // Phones have their sheet instead.
    expect(column().className).toContain("max-md:hidden");

    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(column().hidden).toBe(false);
    expect(within(column()).getByRole("button", { name: "Bericht einplanen" })).toBeTruthy();
    fireEvent.click(toggle());
    expect(column().hidden).toBe(true);
  });

  it("closes with its own button, which gives the focus back", () => {
    show("week");
    fireEvent.click(toggle());
    const close = within(column()).getByRole("button", { name: "Liste schließen" });
    close.focus();
    fireEvent.click(close);
    expect(column().hidden).toBe(true);
    expect(document.activeElement).toBe(toggle());
  });

  it("stays as chosen when the view and the date change", () => {
    const view = show("week");
    fireEvent.click(toggle());
    view.rerender(page("month", "2027-02-10"));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    view.rerender(page("day", "2027-01-05"));
    fireEvent.click(within(column()).getByRole("button", { name: "Bericht einplanen" }));
    expect(planTask).toHaveBeenCalledWith(task, "Europe/Berlin", { day: "2027-01-05" });
  });

  it("says that all is planned, and still opens", () => {
    show("week", "2026-12-31", snapshot({ unplanned: { tasks: [], total: 0 } }));
    expect(toggle().textContent).toMatch(/^Alles eingeplant,/);
    fireEvent.click(toggle());
    expect(within(column()).getByText("Alles eingeplant.")).toBeTruthy();
    expect(column().querySelector("[data-unplanned-heading]")).not.toBeNull();
  });

  it("is not there without such a list", () => {
    show("week", "2026-12-31", snapshot({ unplanned: undefined }));
    expect(screen.queryByRole("button", { name: /Liste ein- oder ausblenden/ })).toBeNull();
    expect(document.querySelector("[data-unplanned-heading]")).toBeNull();
  });
});

describe("the month of a computer", () => {
  const data = snapshot({
    tasks: ["A", "B", "C", "D"].map((id) => dueTask(id, "2026-12-31")),
  });
  const cell = () => screen.getByRole("region", { name: /31. Dezember, 4 Einträge/ });
  const shown = () => within(cell()).queryAllByRole("listitem").map((item) => item.textContent);

  it("shows as many entries as its weeks have room for, and links to the rest", () => {
    // The phone's month measures too.
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
    show("month", "2026-12-31", data);
    expect(shown()).toHaveLength(3);
    const measure = (value: number) => {
      height.mockReturnValue(value);
      act(() => observers.forEach((resized) => resized()));
    };
    // Two lines of 24 px with 2 px between them.
    measure(50);
    expect(shown()).toEqual(["Aufgabe: A", "+33 weitere Einträge am Donnerstag, 31. Dezember"]);
    measure(24);
    expect(shown()).toEqual(["+44 weitere Einträge am Donnerstag, 31. Dezember"]);
    measure(500);
    expect(shown()).toHaveLength(3);
  });
});
