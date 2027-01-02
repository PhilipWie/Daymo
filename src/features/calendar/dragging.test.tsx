// @vitest-environment jsdom
// Dragging on the calendar page. jsdom has no layout, so the boxes are made up:
// a day of the axis is 100 px wide and a minute 1 px high, a day above it or in
// the month is a box of its own.
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import { LONG_PRESS } from "@/lib/pointer-drag";
import { renderWithMessages } from "@/test/render";

import { loadCalendar } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { resetZoom, ZoomProvider } from "./use-zoom";
import { allDay, task, timed } from "./test-events";
import type { CalendarSnapshot, CalendarView as View } from "./types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/calendar",
}));
vi.mock("./api", () => ({ loadCalendar: vi.fn() }));
const api = vi.hoisted(() => ({ sendChange: vi.fn(), loadSnapshot: vi.fn(), loadTask: vi.fn() }));
vi.mock("@/features/tasks/api", () => api);
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

const monday = "2026-12-28";
const now = Date.parse("2026-12-31T13:00:00Z");
const dayNumber = (date: string) => (Date.parse(date) - Date.parse(monday)) / 86_400_000;
/** The column of a day, in whichever week is shown. */
const weekday = (date: string) => ((dayNumber(date) % 7) + 7) % 7;

const rect = (x: number, y: number, width: number, height: number) =>
  ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height }) as DOMRect;

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
let month = false;
let current: CalendarSnapshot;
beforeEach(() => {
  vi.useFakeTimers({ now });
  window.innerHeight = 5000;
  month = false;
  resetZoom();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const data = (this as HTMLElement).dataset;
    if (data.day) return rect(weekday(data.day) * 100, 0, 100, 1440);
    if (data.dropDay) {
      // The month starts on 30 November.
      const index = dayNumber(data.dropDay) + 28;
      return month
        ? rect((index % 7) * 100, Math.floor(index / 7) * 100, 100, 100)
        : rect(weekday(data.dropDay) * 100, 2000, 100, 100);
    }
    return rect(0, 0, 2000, 3000);
  });
  vi.mocked(loadCalendar).mockResolvedValue({ status: "offline" });
  api.loadSnapshot.mockResolvedValue({ status: "offline" });
  api.loadTask.mockResolvedValue({ status: "offline" });
});
afterEach(() => {
  fireEvent.pointerUp(window, { pointerId: 1 });
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const plain = timed("Termin", "2026-12-28T09:00", "2026-12-28T10:00").task;
const report = timed("Bericht", "2026-12-29T08:00", "2026-12-29T09:00").task;
const course = {
  ...timed("Kurs", "2026-12-30T10:00", "2026-12-30T11:00").task,
  repeats: true,
  occurrenceDate: "2026-12-30",
};
const holiday = allDay("Urlaub", "2026-12-29", "2026-12-30").task;
const unplanned = {
  id: "open",
  title: "Steuer",
  version: 1,
  dueDate: null,
  estimateMinutes: 45,
  projectId: null,
  projectColor: null,
};

const snapshot: CalendarSnapshot = {
  readAt: now,
  from: monday,
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  tasks: [plain, report, course, holiday],
  unplanned: { tasks: [unplanned], total: 1 },
};

function show(view: View = "week", of: CalendarSnapshot = snapshot, date = "2026-12-31", zoom = 0) {
  month = view === "month";
  current = month ? { ...of, from: "2026-11-30" } : of;
  const data = current;
  renderWithMessages(
    <ChangesProvider>
      <TasksProvider>
        <CalendarProvider>
          <ZoomProvider initial={zoom}>
            <CalendarView snapshot={data} address={{ view, date }} followsToday={false} now={now} />
          </ZoomProvider>
        </CalendarProvider>
      </TasksProvider>
    </ChangesProvider>,
  );
}

/** The tasks that are not planned, beside the grid. */
const openList = () => {
  const button = screen.getByRole("button", { name: /Liste ein- oder ausblenden/ });
  // As a press does, which ends the wait for the click of an earlier drag.
  fireEvent.pointerDown(button);
  fireEvent.click(button);
};
const entry = (key: string) => document.querySelector<HTMLElement>(`[data-event="${key}"]`)!;
const handle = (key: string) =>
  entry(key).closest("li")!.querySelector<HTMLElement>("[data-resize]")!;
/** The middle of the day, at a time. */
const spot = (date: string, hours: number) => ({
  clientX: dayNumber(date) * 100 + 50,
  clientY: hours * 60,
});
const press = (element: Element, point: object, pointerType = "mouse") =>
  fireEvent.pointerDown(element, { button: 0, pointerId: 1, pointerType, isPrimary: true, ...point });
const moveTo = (point: object) =>
  act(() => void fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, ...point }));
// With the click of a release over, which is swallowed.
const release = async (point: object) =>
  act(async () => {
    fireEvent.pointerUp(window, { pointerId: 1, ...point });
    vi.advanceTimersByTime(1);
  });
async function drag(element: Element, from: object, to: object) {
  press(element, from);
  moveTo(to);
  await release(to);
}
const preview = () => document.querySelector("[data-preview]")?.textContent;

const done = { status: "ok", changed: true, changeId: "change" };
const answer = (outcome: object) => api.sendChange.mockResolvedValue({ outcome });
const sent = () => api.sendChange.mock.calls[0]![0];

describe("moving on the time axis", () => {
  it("shows where it lands, sends day and time, and can be undone", async () => {
    answer(done);
    show();
    press(entry("Termin"), spot(monday, 9.5));
    moveTo(spot("2026-12-29", 11.5));
    expect(preview()).toBe("11:00 – 12:00");
    await release(spot("2026-12-29", 11.5));
    expect(sent()).toMatchObject({
      type: "update",
      id: "Termin",
      input: { dueDate: "2026-12-29", dueTime: "11:00", expectedVersion: 1 },
    });
    expect(sent().input).not.toHaveProperty("occurrenceDate");
    expect(screen.getByText(/„Termin“ verschoben auf .*11:00/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Rückgängig" })).toBeDefined();
  });

  it("sends nothing when nothing changed, on Escape, and outside the axis", async () => {
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 9.6));
    press(entry("Termin"), spot(monday, 9.5));
    moveTo(spot("2026-12-29", 11.5));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(preview()).toBeUndefined();
    await release(spot("2026-12-29", 11.5));
    await drag(entry("Termin"), spot(monday, 9.5), { clientX: 1500, clientY: 2500 });
    expect(api.sendChange).not.toHaveBeenCalled();
    expect(api.loadTask).not.toHaveBeenCalled();
  });

  it("opens on a click, and not after a drag", async () => {
    answer(done);
    show();
    press(entry("Termin"), spot(monday, 9.5));
    moveTo(spot(monday, 12));
    // The click of a release comes right after it.
    await act(async () => {
      fireEvent.pointerUp(window, { pointerId: 1, ...spot(monday, 12) });
      fireEvent.click(entry("Termin"));
    });
    expect(api.loadTask).not.toHaveBeenCalled();
    press(entry("Bericht"), spot("2026-12-29", 8.5));
    await release(spot("2026-12-29", 8.5));
    await act(async () => void fireEvent.click(entry("Bericht")));
    expect(api.loadTask).toHaveBeenCalledWith("Bericht");
  });

  it("rolls back with a message when it fails", async () => {
    answer({ status: "offline" });
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 12.5));
    expect(screen.getByText(/„Termin“ wurde vielleicht nicht gespeichert/)).toBeDefined();
    expect(entry("Termin").textContent).toContain("09:00 – 10:00");
  });

  it("says so on a conflict and overwrites nothing", async () => {
    answer({ status: "conflict", current: { version: 2 } });
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 12.5));
    expect(screen.getByText(/„Termin“ wurde nicht gespeichert/)).toBeDefined();
    expect(api.sendChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(entry("Termin").textContent).toContain("09:00 – 10:00");
  });

  it("leaves an entry that is on its way where it is", async () => {
    let arrive = () => {};
    api.sendChange.mockReturnValue(
      new Promise((resolve) => {
        arrive = () => resolve({ outcome: done });
      }),
    );
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 12.5));
    await drag(entry("Termin"), spot(monday, 12.5), spot(monday, 15));
    expect(api.sendChange).toHaveBeenCalledTimes(1);
    // The queue of requests goes on with the next test.
    await act(async () => arrive());
  });

  it("keeps the focus on the moved entry", async () => {
    answer(done);
    show();
    entry("Termin").focus();
    await drag(entry("Termin"), spot(monday, 9.5), spot("2026-12-29", 9.5));
    await act(async () => void vi.advanceTimersByTime(50));
    expect((document.activeElement as HTMLElement).dataset.event).toBe("Termin");
  });
});

describe("the lower edge", () => {
  it("changes the length", async () => {
    answer(done);
    show();
    await drag(handle("Termin"), spot(monday, 10), spot(monday, 11.25));
    expect(sent().input).toEqual({ estimateMinutes: 135, expectedVersion: 1 });
    expect(screen.getByText(/Dauer von „Termin“ geändert/)).toBeDefined();
  });

  it("is at least 15 minutes", async () => {
    answer(done);
    show();
    await drag(handle("Bericht"), spot("2026-12-29", 9), spot("2026-12-29", 2));
    expect(sent().input).toMatchObject({ estimateMinutes: 15 });
  });
});

describe("with a finger", () => {
  it("moves after a long press", async () => {
    answer(done);
    show();
    press(entry("Bericht"), spot("2026-12-29", 8.5), "touch");
    await act(async () => void vi.advanceTimersByTime(LONG_PRESS));
    moveTo(spot("2026-12-31", 10.5));
    await release(spot("2026-12-31", 10.5));
    expect(sent().input).toMatchObject({ dueDate: "2026-12-31", dueTime: "10:00" });
  });
});

describe("from the list of tasks without a time", () => {
  const button = () => screen.getByRole("button", { name: "Steuer einplanen" });
  const outside = { clientX: 5000, clientY: 100 };

  it.each(["day", "week"] as const)("sets day, time and length in the %s", async (view) => {
    answer(done);
    show(view);
    openList();
    expect(screen.getByText(/In den Kalender ziehen/)).toBeDefined();
    press(button(), outside);
    moveTo(spot("2026-12-31", 14.1));
    expect(preview()).toBe("14:00 – 14:45");
    await release(spot("2026-12-31", 14.1));
    expect(sent()).toMatchObject({
      type: "update",
      id: "open",
      input: { dueDate: "2026-12-31", dueTime: "14:00", estimateMinutes: 45 },
    });
    expect(screen.getByText("„Steuer“ eingeplant")).toBeDefined();
  });

  it("takes 30 minutes without an estimate", async () => {
    answer(done);
    const task = { ...unplanned, estimateMinutes: null };
    show("week", { ...snapshot, unplanned: { tasks: [task], total: 1 } });
    openList();
    await drag(button(), outside, spot("2026-12-31", 11));
    expect(sent().input).toMatchObject({ estimateMinutes: 30 });
  });

  it("offers no dragging beside the month, which has no times", () => {
    const hint = () => screen.queryByText(/^In den Kalender ziehen/);
    show("month");
    openList();
    expect(button()).toBeTruthy();
    expect(hint()).toBeNull();
    press(button(), outside);
    moveTo({ clientX: 350, clientY: 450 });
    expect(document.querySelector("[data-lifted]")).toBeNull();
  });
});

describe("a date of a series", () => {
  it("moves alone, without a question", async () => {
    answer(done);
    show();
    await drag(entry("Kurs@2026-12-30"), spot("2026-12-30", 10.5), spot("2026-12-31", 12.5));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent().input).toMatchObject({
      dueDate: "2026-12-31",
      dueTime: "12:00",
      occurrenceDate: "2026-12-30",
    });
  });
});

describe("clock changes", () => {
  it("keeps the length in the repeated hour", async () => {
    vi.setSystemTime(Date.parse("2026-10-24T10:00:00Z"));
    answer(done);
    const early = timed("Bericht", "2026-10-25T00:00", "2026-10-25T01:00").task;
    const week = { from: "2026-10-19", to: "2026-10-25", tasks: [early] };
    show("week", { ...snapshot, ...week }, "2026-10-25");
    const column = (hours: number) => ({
      clientX: weekday("2026-10-25") * 100 + 50,
      clientY: hours * 60,
    });
    press(entry("Bericht"), column(0.5));
    moveTo(column(2.5));
    await release(column(2.5));
    expect(sent().input).toMatchObject({ dueDate: "2026-10-25", dueTime: "02:00" });
    expect(sent().input).not.toHaveProperty("estimateMinutes");
  });
});

describe("what lies over the grid", () => {
  afterEach(() => {
    delete (document as Partial<Document>).elementFromPoint;
  });

  it("is outside", async () => {
    const nav = document.body.appendChild(document.createElement("nav"));
    document.elementFromPoint = () => nav;
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 12));
    expect(api.sendChange).not.toHaveBeenCalled();
    nav.remove();
  });
});

describe("by whole days", () => {
  const above = (date: string) => ({ clientX: dayNumber(date) * 100 + 50, clientY: 2050 });
  const cell = (date: string) => {
    const index = dayNumber(date) + 28;
    return { clientX: (index % 7) * 100 + 50, clientY: Math.floor(index / 7) * 100 + 50 };
  };
  const bar = (date: string) =>
    document.querySelector(`[data-drop-day="${date}"] [data-event="Urlaub"]`)!;

  it("moves a bar relative to the day that was grabbed", async () => {
    answer(done);
    show();
    await drag(bar("2026-12-30"), above("2026-12-30"), above("2027-01-01"));
    // The last day follows on the server.
    expect(sent().input).toEqual({ dueDate: "2026-12-31", expectedVersion: 1 });
  });

  it("counts the day that was grabbed once, at the press", async () => {
    answer(done);
    show();
    const cellOfBar = bar("2026-12-30").closest<HTMLElement>("[data-drop-day]")!;
    press(bar("2026-12-30"), above("2026-12-30"));
    moveTo(above("2026-12-31"));
    cellOfBar.dataset.dropDay = "2026-12-28";
    moveTo(above("2027-01-01"));
    cellOfBar.dataset.dropDay = "2026-12-30";
    await release(above("2027-01-01"));
    expect(sent().input).toMatchObject({ dueDate: "2026-12-31" });
  });

  it("keeps the time in the month", async () => {
    answer(done);
    show("month");
    const entry = document.querySelector('[data-drop-day] [data-event="Termin"]')!;
    await drag(entry, cell(monday), cell("2026-12-31"));
    expect(sent().input).toEqual({ dueDate: "2026-12-31", expectedVersion: 1 });
  });

  it("takes the time away off the axis, and gives one on it", async () => {
    answer(done);
    show();
    await drag(entry("Termin"), spot(monday, 9.5), above("2026-12-31"));
    expect(sent().input).toMatchObject({ dueDate: "2026-12-31", dueTime: null });
  });

  it("gives a whole day task a time on the axis", async () => {
    answer(done);
    const untimed = task("Müll", "2026-12-30");
    show("week", { ...snapshot, tasks: [untimed] });
    const chip = document.querySelector('[data-drop-day="2026-12-30"] [data-event="Müll"]')!;
    await drag(chip, above("2026-12-30"), spot("2026-12-31", 16));
    expect(sent().input).toMatchObject({ dueDate: "2026-12-31", dueTime: "16:00" });
  });
});

describe("in other sizes", () => {
  it.each([
    [-3, "11:00 – 12:00"],
    [3, "11:00 – 12:00"],
  ])("lands at the same time in size %i", async (zoom, text) => {
    answer(done);
    show("week", snapshot, "2026-12-31", zoom);
    press(entry("Termin"), spot(monday, 9.5));
    moveTo(spot("2026-12-29", 11.5));
    expect(preview()).toBe(text);
    await release(spot("2026-12-29", 11.5));
    expect(sent().input).toMatchObject({ dueDate: "2026-12-29", dueTime: "11:00" });
  });

  it.each([
    [-3, 65],
    [0, 30],
    [3, 17],
  ])("draws the preview of a short time high enough in size %i", (zoom, minutes) => {
    show("week", snapshot, "2026-12-31", zoom);
    press(handle("Termin"), spot(monday, 10));
    moveTo(spot(monday, 9.25));
    expect(preview()).toBe("09:00 – 09:15");
    const box = document.querySelector<HTMLElement>("[data-preview]")!;
    expect(box.style.height).toBe(`calc(${minutes / 60} * var(--hour))`);
    // Given up, or the end of the test would drop it.
    fireEvent.keyDown(window, { key: "Escape" });
  });

  it("is not zoomed under a drag", () => {
    show("week");
    press(entry("Termin"), spot(monday, 9.5));
    moveTo(spot("2026-12-29", 11.5));
    fireEvent.keyDown(window, { key: "+" });
    expect(document.querySelector("[data-zoom]")!.getAttribute("data-zoom")).toBe("0");
    fireEvent.keyDown(window, { key: "Escape" });
  });

  const second = { button: 0, pointerId: 2, pointerType: "touch", isPrimary: false };

  it("gives up a waiting press for a second finger, which drags nothing", async () => {
    show();
    press(entry("Bericht"), spot("2026-12-29", 8.5), "touch");
    fireEvent.pointerDown(entry("Termin"), { ...second, ...spot(monday, 9.5) });
    await act(async () => void vi.advanceTimersByTime(LONG_PRESS));
    expect(document.querySelector("[data-lifted]")).toBeNull();
  });

  it("keeps a drag that runs when a second finger comes", async () => {
    show();
    press(entry("Bericht"), spot("2026-12-29", 8.5), "touch");
    await act(async () => void vi.advanceTimersByTime(LONG_PRESS));
    fireEvent.pointerDown(entry("Termin"), { ...second, ...spot(monday, 9.5) });
    expect(document.querySelector("[data-lifted]")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
  });
});
