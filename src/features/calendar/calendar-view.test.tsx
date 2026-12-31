// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { loadCalendar } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { allDay, dueTask, timed } from "./test-events";
import type { CalendarSnapshot, CalendarView as View } from "./types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn() }));
const watchers = vi.hoisted(() => new Set<() => void>());
vi.mock("@/features/tasks/tasks-provider", () => ({
  useTasks: () => ({
    watch: (listener: () => void) => {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  }),
}));
vi.mock("@/components/changes/changes-provider", () => ({
  useParticipant: () => {},
  useHoldErrors: () => {},
  useChanges: () => ({ stamp: () => 1 }),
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
  events: [],
  tasks: [],
  ...more,
});

const show = (view: View | null, data = snapshot(), date = "2026-12-31") =>
  renderWithMessages(
    <CalendarProvider>
      <CalendarView snapshot={data} address={{ view, date }} followsToday={false} now={now} />
    </CalendarProvider>,
  );

const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
/** The texts of the lists of one day, in the order in which they are read. */
const listed = (day: string) =>
  within(screen.getByRole("region", { name: day }))
    .queryAllByRole("listitem")
    .map((item) => item.textContent);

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
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("28. Dez. – 3. Jan. 2027");
    expect(href("Vorige Woche")).toBe("/calendar?view=week&date=2026-12-24");
    expect(href("Nächste Woche")).toBe("/calendar?view=week&date=2027-01-07");
    expect(href("Heute")).toBe("/calendar?view=week");
    expect(href("Monat")).toBe("/calendar?view=month&date=2026-12-31");
    expect(screen.getByRole("link", { name: "Woche" }).getAttribute("aria-current")).toBe("page");
  });

  it("steps by day for the phone and by week for a wide screen without a view", () => {
    show(null);
    expect(href("Nächster Tag")).toBe("/calendar?date=2027-01-01");
    expect(href("Nächste Woche")).toBe("/calendar?date=2027-01-07");
  });

  it("gives a screen reader the items of each day in order", () => {
    show("week", data);
    expect(listed("Donnerstag, 31. Dezember")).toEqual([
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
    expect(listed("Donnerstag, 31. Dezember")).toEqual([
      "Aufgabe: A",
      "Aufgabe: B",
      "+22 weitere Einträge am Donnerstag, 31. Dezember",
    ]);
    expect(href("2 weitere Einträge am Donnerstag, 31. Dezember")).toBe(
      "/calendar?view=day&date=2026-12-31",
    );
  });

  it("opens an event to read it", () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    show("day", data);
    fireEvent.click(screen.getByRole("button", { name: /Früh/ }));
    expect(screen.getByRole("dialog").textContent).toContain("31.12.2026, 09:00 – 10:30");
  });

  it("reads again after a change of a task and shows the newer state", async () => {
    show("week");
    vi.mocked(loadCalendar).mockResolvedValue(
      snapshot({ readAt: now + 1, tasks: [dueTask("Neu", "2026-12-31")] }),
    );
    await act(async () => watchers.forEach((listener) => listener()));
    expect(loadCalendar).toHaveBeenLastCalledWith("2026-12-28", "2027-01-03", expect.any(Number));
    expect(listed("Donnerstag, 31. Dezember")).toEqual(["Aufgabe: Neu"]);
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
});
