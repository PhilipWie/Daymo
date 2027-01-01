// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { loadCalendar } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { agendaDays } from "./agenda";
import { layoutBars } from "./rows";
import { allDay, dueTask, timed } from "./test-events";
import { aboveRows } from "./time-grid";
import type { CalendarSnapshot, CalendarView as View } from "./types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn() }));
const watchers = vi.hoisted(() => new Set<() => void>());
vi.mock("@/features/tasks/tasks-provider", () => ({
  useTasks: () => ({
    pending: [],
    watch: (listener: () => void) => {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  }),
}));
vi.mock("@/components/changes/changes-provider", () => ({
  useParticipant: () => {},
  useHoldErrors: () => {},
  useDialogTurn: () => true,
  useChanges: () => ({ stamp: () => 1, quiet: () => {} }),
}));

// Thursday, 31 December 2026, 14:00 in Berlin.
const now = Date.parse("2026-12-31T13:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ now });
  vi.mocked(loadCalendar).mockResolvedValue({ status: "signed_out" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const snapshot = (more: Partial<CalendarSnapshot> = {}): CalendarSnapshot => ({
  readAt: now,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events: [],
  tasks: [],
  ...more,
});

const page = (view: View | null, data = snapshot(), date = "2026-12-31", followsToday = false) => (
  <CalendarProvider>
    <CalendarView snapshot={data} address={{ view, date }} followsToday={followsToday} now={now} />
  </CalendarProvider>
);
const show = (...args: Parameters<typeof page>) => renderWithMessages(page(...args));

function withDialogs() {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
}

const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
/** The texts of the lists of one day, in the order in which they are read. */
const listed = (day: string) =>
  within(screen.getByRole("region", { name: day }))
    .queryAllByRole("listitem")
    .map((item) => item.textContent);

const todayName = "Donnerstag, 31. Dezember, Heute";

const data = snapshot({
  events: [
    timed("Spät", "2026-12-31T18:00", "2026-12-31T19:00"),
    timed("Früh", "2026-12-31T09:00", "2026-12-31T10:30"),
    allDay("Silvester", "2026-12-31"),
  ],
  tasks: [dueTask("Müll", "2026-12-31")],
});

describe("CalendarView", () => {
  it("links to the week before and after, to today and to the other views", () => {
    show("week");
    // The title of a wide screen, beside the month of the phone.
    const title = within(screen.getByRole("heading", { level: 1 }));
    expect(title.getByText("28. Dez. – 3. Jan. 2027")).toBeTruthy();
    expect(href("Vorige Woche")).toBe("/calendar?view=week&date=2026-12-24");
    expect(href("Nächste Woche")).toBe("/calendar?view=week&date=2027-01-07");
    fireEvent.click(title.getByRole("button", { name: "Dezember" }));
    expect(href("Heute")).toBe("/calendar?view=week");
    expect(href("Monat")).toBe("/calendar?view=month&date=2026-12-31");
    expect(screen.getByRole("link", { name: "Woche" }).getAttribute("aria-current")).toBe("page");
  });

  it("steps by day for the phone and by week for a wide screen without a view", () => {
    const matches = vi.fn().mockReturnValue({ matches: false });
    vi.stubGlobal("matchMedia", matches);
    show(null);
    // The controls of a wide screen. A phone has its menu, its strip and swipes.
    expect(screen.queryByRole("link", { name: "Nächster Tag" })).toBeNull();
    expect(href("Nächste Woche")).toBe("/calendar?date=2027-01-07");
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(router.push).toHaveBeenLastCalledWith("/calendar?date=2027-01-01");
    matches.mockReturnValue({ matches: true });
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(router.push).toHaveBeenLastCalledWith("/calendar?date=2026-12-25");
    vi.unstubAllGlobals();
  });

  it("gives a screen reader the items of each day in order", () => {
    show("week", data);
    expect(listed(todayName)).toEqual([
      "Silvester",
      "Aufgabe: Müll",
      "Früh 09:00 – 10:30",
      "Spät 18:00 – 19:00",
    ]);
    expect(listed("Freitag, 1. Januar")).toEqual([]);
  });

  it("draws the line of now on today only, and moves it", () => {
    const view = show("week");
    const line = () => view.container.querySelector<HTMLElement>("[data-now]")!;
    expect(view.container.querySelectorAll("[data-now]")).toHaveLength(1);
    expect(line().closest("section")!.getAttribute("aria-labelledby")).toBe("day-2026-12-31-week");
    expect(line().style.top).toBe("calc(14 * var(--hour))");
    act(() => void vi.advanceTimersByTime(30 * 60_000));
    expect(line().style.top).toBe("calc(14.5 * var(--hour))");
  });

  it("counts what does not fit above the axis of a week, but not of a day", () => {
    const many = snapshot({
      tasks: ["A", "B", "C", "D"].map((id) => dueTask(id, "2026-12-31")),
    });
    show("week", many);
    expect(listed(todayName)).toEqual([
      "Aufgabe: A",
      "Aufgabe: B",
      "+22 weitere Einträge am Donnerstag, 31. Dezember",
    ]);
    expect(href("2 weitere Einträge am Donnerstag, 31. Dezember")).toBe(
      "/calendar?view=day&date=2026-12-31",
    );
  });

  it("reads again after a change of a task and shows the newer state", async () => {
    show("week");
    vi.mocked(loadCalendar).mockResolvedValue(
      snapshot({ readAt: now + 1, tasks: [dueTask("Neu", "2026-12-31")] }),
    );
    await act(async () => watchers.forEach((listener) => listener()));
    expect(loadCalendar).toHaveBeenLastCalledWith("2026-12-28", "2027-01-03", expect.any(Number));
    expect(listed(todayName)).toEqual(["Aufgabe: Neu"]);
  });

  it("moves with the keys, but not while something is typed", () => {
    show("week");
    for (const key of ["ArrowRight", "t", "m"]) fireEvent.keyDown(document.body, { key });
    expect(router.push.mock.calls.map(([address]) => address)).toEqual([
      "/calendar?view=week&date=2027-01-07",
      "/calendar?view=week",
      "/calendar?view=month&date=2026-12-31",
    ]);
    const input = document.body.appendChild(document.createElement("input"));
    fireEvent.keyDown(input, { key: "d" });
    expect(router.push).toHaveBeenCalledTimes(3);
    input.remove();
  });

  it("reads the page again at midnight if the address has no date", async () => {
    show("week", snapshot(), "2026-12-31", true);
    expect(router.refresh).not.toHaveBeenCalled();
    await act(async () => void vi.advanceTimersByTime(10 * 60 * 60_000 + 5_000));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("reads an older page again when it appears, and only once", () => {
    const view = show("week", snapshot(), "2026-12-30", true);
    view.rerender(page("week", snapshot(), "2026-12-29", true));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("leaves a date in the address as it is", () => {
    show("week", snapshot(), "2026-12-30");
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("steps on from the date asked for last", () => {
    const view = show("week");
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(href("Nächste Woche")).toBe("/calendar?view=week&date=2027-01-14");
    expect(screen.getByRole("status").textContent).toBe("Wird geladen …");
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(router.push).toHaveBeenLastCalledWith("/calendar?view=week&date=2027-01-14");

    // The first one arrives, then the second.
    view.rerender(page("week", snapshot(), "2027-01-07"));
    expect(href("Nächste Woche")).toBe("/calendar?view=week&date=2027-01-21");
    view.rerender(page("week", snapshot(), "2027-01-14"));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("forgets a step after back and after a navigation that never arrives", () => {
    show("week");
    const next = "/calendar?view=week&date=2027-01-07";
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(href("Nächste Woche")).toBe(next);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    act(() => void vi.advanceTimersByTime(10_000));
    expect(href("Nächste Woche")).toBe(next);
  });

  const four = ["A", "B", "C", "D"].map((id) =>
    timed(id, "2026-12-31T09:00", "2026-12-31T10:00"),
  );

  it("shows two of four overlapping events in a week, and all of them in a day", () => {
    withDialogs();
    const view = show("week", snapshot({ events: four }));
    expect(listed(todayName)).toEqual([
      "A 09:00 – 10:00",
      "B 09:00 – 10:00",
      "+22 weitere Einträge am Donnerstag, 31. Dezember",
    ]);
    expect(href("2 weitere Einträge am Donnerstag, 31. Dezember")).toBe(
      "/calendar?view=day&date=2026-12-31",
    );
    fireEvent.click(screen.getByRole("button", { name: /^B/ }));
    expect(screen.getByRole("dialog").querySelector("input")!.value).toBe("B");
    view.unmount();

    show("day", snapshot({ events: four }));
    expect(listed(todayName)).toHaveLength(4);
  });

  it("reads again when the window gets the focus after a while", async () => {
    show("week");
    await act(async () => {});
    vi.mocked(loadCalendar).mockClear();
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(loadCalendar).not.toHaveBeenCalled();
    vi.setSystemTime(now + 61_000);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(loadCalendar).toHaveBeenCalledTimes(1);
  });

  it("does not show a late answer for days that are no longer shown", async () => {
    let answer!: (value: CalendarSnapshot) => void;
    vi.mocked(loadCalendar).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const view = show("week");
    const later = snapshot({ from: "2027-01-04", to: "2027-01-10" });
    view.rerender(page("week", later, "2027-01-07"));
    await act(async () =>
      answer(snapshot({ readAt: now + 1, tasks: [dueTask("Alt", "2027-01-07")] })),
    );
    expect(screen.queryByText("Alt")).toBeNull();
    expect(listed("Donnerstag, 7. Januar")).toEqual([]);
  });
});

describe("aboveRows", () => {
  const rowsOfLastDay = (ids: string[]) => {
    // Each bar starts a day later than the one before, so each has its own row.
    const events = ids.map((id, index) =>
      allDay(id, `2027-03-0${index + 1}`, index === ids.length - 1 ? "2027-03-05" : "2027-03-04"),
    );
    const days = ["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05"];
    const settings = { locale: "de" as const, timeZone: "Europe/Berlin" };
    const [{ items }] = agendaDays(events, [], ["2027-03-05"], settings) as [
      ReturnType<typeof agendaDays>[number],
    ];
    const { shown, more } = aboveRows(items, layoutBars(events, days, settings.timeZone));
    return { rows: shown.map(({ row }) => row), more };
  };

  it("shows a bar in the third row", () => {
    expect(rowsOfLastDay(["a", "b", "c"])).toEqual({ rows: [2], more: 0 });
  });

  it("counts a bar in the fourth row, also if it is the only one of its day", () => {
    expect(rowsOfLastDay(["a", "b", "c", "d"])).toEqual({ rows: [], more: 1 });
  });
});
