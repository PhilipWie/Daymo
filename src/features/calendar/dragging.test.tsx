// @vitest-environment jsdom
// Dragging on the calendar page. jsdom has no layout, so the boxes are made up:
// a day of the axis is 100 px wide and a minute 1 px high, a day above it or in
// the month is a box of its own.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { PlanningProvider } from "@/features/planning/planning-provider";
import type { BlockView } from "@/features/planning/types";
import { instantOf } from "@/lib/due-date";
import { LONG_PRESS } from "@/lib/pointer-drag";
import { renderWithMessages } from "@/test/render";

import { loadCalendar, sendChange, type Outcome } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { resetZoom, ZoomProvider } from "./use-zoom";
import { allDay, occurrence, timed } from "./test-events";
import type { CalendarSnapshot, CalendarView as View, EventView, TimedEventView } from "./types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/calendar",
}));
vi.mock("./api", () => ({ sendChange: vi.fn(), loadCalendar: vi.fn() }));
const sendBlock = vi.hoisted(() => vi.fn());
vi.mock("@/features/planning/api", () => ({ sendBlock, loadBlockTask: vi.fn() }));
vi.mock("@/features/tasks/tasks-provider", () => ({
  useTasks: () => ({ pending: [], watch: () => () => {} }),
}));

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
});
afterEach(() => {
  fireEvent.pointerUp(window, { pointerId: 1 });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const at = (date: string, time: string) => instantOf(date, time, "Europe/Berlin").toISOString();

const block: BlockView = {
  id: "block",
  taskId: "task",
  title: "Bericht",
  startsAt: at("2026-12-29", "08:00"),
  endsAt: at("2026-12-29", "09:00"),
  version: 3,
  taskVersion: 1,
  completed: false,
  priority: "none",
  parentId: null,
  recurrenceRule: null,
  projectId: null,
  projectName: null,
  projectColor: null,
};
const unplanned = {
  id: "open",
  title: "Steuer",
  priority: "none" as const,
  version: 1,
  dueDate: null,
  dueTime: null,
  estimateMinutes: 45,
  projectId: null,
  projectName: null,
  projectColor: null,
};
const course = occurrence(timed("Kurs", "2026-12-30T10:00", "2026-12-30T11:00"));

const snapshot: CalendarSnapshot = {
  readAt: now,
  from: monday,
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: { Kurs: course.series },
  events: [
    timed("Termin", "2026-12-28T09:00", "2026-12-28T10:00"),
    timed("Fern", "2026-12-31T09:00", "2026-12-31T10:00", "America/New_York"),
    course.event,
    allDay("Urlaub", "2026-12-29", "2026-12-30"),
  ],
  tasks: [],
  blocks: [block],
  unplanned: { tasks: [unplanned], total: 1 },
};

function show(view: View = "week", of: CalendarSnapshot = snapshot, date = "2026-12-31", zoom = 0) {
  month = view === "month";
  current = month ? { ...of, from: "2026-11-30" } : of;
  const data = current;
  renderWithMessages(
    <ChangesProvider>
      <PlanningProvider>
        <CalendarProvider>
          <ZoomProvider initial={zoom}>
            <CalendarView snapshot={data} address={{ view, date }} followsToday={false} now={now} />
          </ZoomProvider>
        </CalendarProvider>
      </PlanningProvider>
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

const ok: Outcome = {
  status: "ok",
  item: snapshot.events[0]!,
  changed: true,
  changeId: "change",
  versions: [],
};
const answer = (outcome: Outcome) => vi.mocked(sendChange).mockResolvedValue({ outcome });
const sent = () => vi.mocked(sendChange).mock.calls[0]![0];
const sentBlock = () => sendBlock.mock.calls[0]![0];
const answerBlock = () =>
  sendBlock.mockResolvedValue({
    outcome: {
      status: "ok",
      item: block,
      changed: true,
      changeId: "change",
      versions: [],
    } as never,
  });

describe("moving on the time axis", () => {
  it("shows where it lands, sends local times, and can be undone", async () => {
    answer(ok);
    show();
    press(entry("Termin"), spot(monday, 9.5));
    moveTo(spot("2026-12-29", 11.5));
    expect(preview()).toBe("11:00 – 12:00");
    await release(spot("2026-12-29", 11.5));
    expect(preview()).toBeUndefined();
    expect(sent()).toEqual({
      type: "update",
      id: "Termin",
      input: {
        start: "2026-12-29T11:00",
        end: "2026-12-29T12:00",
        timeZone: "Europe/Berlin",
        expectedVersion: 1,
      },
    });
    expect(screen.getByText(/„Termin“ verschoben auf .*11:00/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Rückgängig" })).toBeDefined();
  });

  it("keeps the zone of an event from elsewhere", async () => {
    answer(ok);
    show();
    // 09:00 in New York is 15:00 here.
    await drag(entry("Fern"), spot("2026-12-31", 15), spot("2026-12-31", 16));
    expect(sent()).toMatchObject({
      input: { start: "2026-12-31T10:00", end: "2026-12-31T11:00", timeZone: "America/New_York" },
    });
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
    expect(sendChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on a click, and not after a drag", async () => {
    answer(ok);
    show();
    press(entry("Termin"), spot(monday, 9.5));
    moveTo(spot(monday, 12));
    // The click of a release comes right after it.
    act(() => {
      fireEvent.pointerUp(window, { pointerId: 1, ...spot(monday, 12) });
      fireEvent.click(entry("Termin"));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    press(entry("Fern"), spot("2026-12-31", 15));
    await release(spot("2026-12-31", 15));
    act(() => void fireEvent.click(entry("Fern")));
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("rolls back with a message when it fails", async () => {
    answer({ status: "offline" });
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 12.5));
    expect(screen.getByText(/„Termin“ wurde vielleicht nicht gespeichert/)).toBeDefined();
    expect(entry("Termin").textContent).toContain("09:00 – 10:00");
  });

  it("says so on a conflict and overwrites nothing", async () => {
    answer({ status: "conflict", current: snapshot.events[0]! });
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 12.5));
    expect(screen.getByText(/„Termin“ wurde nicht gespeichert: Der Termin wurde woanders/)).toBeDefined();
    expect(sendChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(entry("Termin").textContent).toContain("09:00 – 10:00");
  });

  it("leaves an entry that is on its way where it is", async () => {
    let arrive = () => {};
    vi.mocked(sendChange).mockReturnValue(
      new Promise((resolve) => {
        arrive = () => resolve({ outcome: ok });
      }),
    );
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 12.5));
    await drag(entry("Termin"), spot(monday, 12.5), spot(monday, 15));
    expect(sendChange).toHaveBeenCalledTimes(1);
    // The queue of requests goes on with the next test.
    await act(async () => arrive());
  });

  it("keeps the focus on the moved entry", async () => {
    answer(ok);
    show();
    entry("Termin").focus();
    await drag(entry("Termin"), spot(monday, 9.5), spot("2026-12-29", 9.5));
    await act(async () => void vi.advanceTimersByTime(50));
    expect((document.activeElement as HTMLElement).dataset.event).toBe("Termin");
  });
});

describe("the lower edge", () => {
  it("changes the length of an event", async () => {
    answer(ok);
    show();
    await drag(handle("Termin"), spot(monday, 10), spot(monday, 11.25));
    expect(sent()).toMatchObject({ input: { start: "2026-12-28T09:00", end: "2026-12-28T11:15" } });
    expect(screen.getByText(/Dauer von „Termin“ geändert/)).toBeDefined();
  });

  it("changes the minutes of a block, at least 15", async () => {
    answerBlock();
    show();
    await drag(handle("block"), spot("2026-12-29", 9), spot("2026-12-29", 2));
    expect(sentBlock()).toMatchObject({ type: "update", input: { minutes: 15, expectedVersion: 3 } });
    expect(sentBlock()).not.toHaveProperty("input.start");
  });
});

describe("blocks and tasks", () => {
  it("moves a block with a finger after a long press", async () => {
    answerBlock();
    show();
    press(entry("block"), spot("2026-12-29", 8.5), "touch");
    await act(async () => void vi.advanceTimersByTime(LONG_PRESS));
    expect(document.querySelector("[data-lifted]")).not.toBeNull();
    moveTo(spot("2026-12-30", 13.5));
    await release(spot("2026-12-30", 13.5));
    expect(document.querySelector("[data-lifted]")).toBeNull();
    expect(sentBlock()).toMatchObject({
      type: "update",
      id: "block",
      input: { start: "2026-12-30T13:00", timeZone: "Europe/Berlin" },
    });
    expect(sentBlock()).not.toHaveProperty("input.minutes");
  });

  it("plans a task with its suggested length", async () => {
    answerBlock();
    show();
    openList();
    expect(screen.getByText("In den Kalender ziehen")).toBeDefined();
    const button = screen.getByRole("button", { name: "Steuer einplanen" });
    press(button, { clientX: 50, clientY: 2500 });
    moveTo(spot("2027-01-02", 14.1));
    expect(preview()).toBe("14:00 – 14:45");
    await release(spot("2027-01-02", 14.1));
    expect(sentBlock()).toMatchObject({
      type: "create",
      input: { taskId: "open", start: "2027-01-02T14:00", minutes: 45, timeZone: "Europe/Berlin" },
    });
    expect(screen.getByText("„Steuer“ eingeplant")).toBeDefined();
  });
});

describe("from the list beside the grid", () => {
  const task = () => screen.getByRole("button", { name: "Steuer einplanen" });
  const outside = { clientX: 5000, clientY: 100 };

  it.each(["day", "week"] as const)("plans on the axis of the %s", async (view) => {
    answerBlock();
    show(view);
    openList();
    await drag(task(), outside, spot("2026-12-31", 11));
    expect(sentBlock().input).toMatchObject({
      taskId: "open",
      start: "2026-12-31T11:00",
      minutes: 45,
    });
  });

  it("offers no dragging beside the month, which has no times", () => {
    const hint = () => screen.queryByText(/^In den Kalender ziehen/);
    show("week");
    openList();
    expect(hint()).toBeTruthy();
    cleanup();

    show("month");
    openList();
    expect(task()).toBeTruthy();
    expect(hint()).toBeNull();
    press(task(), outside);
    moveTo({ clientX: 350, clientY: 450 });
    expect(document.querySelector("[data-lifted]")).toBeNull();
  });
});

describe("an occurrence of a series", () => {
  const key = "Kurs@2026-12-30";
  const choose = async (name: string) =>
    act(async () => void fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name })));

  it("sends only this one", async () => {
    answer(ok);
    show();
    await drag(entry(key), spot("2026-12-30", 10.5), spot("2026-12-31", 12.5));
    expect(sendChange).not.toHaveBeenCalled();
    await choose("Nur dieser Termin");
    expect(sent()).toMatchObject({
      type: "updateOccurrence",
      date: "2026-12-30",
      input: { start: "2026-12-31T12:00", end: "2026-12-31T13:00" },
    });
  });

  it("changes the whole series at once when the day stays", async () => {
    answer(ok);
    show();
    await drag(entry(key), spot("2026-12-30", 10.5), spot("2026-12-30", 12.5));
    await choose("Ganze Serie");
    expect(sent()).toMatchObject({
      type: "update",
      id: "Kurs",
      input: { start: "2026-12-23T12:00", end: "2026-12-23T13:00" },
    });
  });

  it("opens the form of the series when the day changed", async () => {
    show();
    await drag(entry(key), spot("2026-12-30", 10.5), spot("2026-12-31", 12.5));
    await choose("Ganze Serie");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByLabelText<HTMLInputElement>("Ganze Serie").checked).toBe(true);
    expect(dialog.getByLabelText<HTMLInputElement>("Beginn").value).toBe("2026-12-24");
    expect(dialog.getByLabelText<HTMLInputElement>("Beginn, Uhrzeit").value).toBe("12:00");
    expect(sendChange).not.toHaveBeenCalled();
  });

  it("stays as it was on cancel", async () => {
    show();
    await drag(entry(key), spot("2026-12-30", 10.5), spot("2026-12-31", 12.5));
    await choose("Abbrechen");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendChange).not.toHaveBeenCalled();
  });
});

describe("the series of a changed occurrence", () => {
  // Wednesdays 10 to 11, but this week's was set to 14 to 15.
  const moved = timed("Kurs", "2026-12-30T14:00", "2026-12-30T15:00");
  const changed = occurrence(moved, true);
  const series: TimedEventView = {
    ...changed.series,
    startsAt: at("2026-12-23", "10:00"),
    endsAt: at("2026-12-23", "11:00"),
  };
  const key = "Kurs@2026-12-30";
  const withCourse = (event: EventView, of: EventView = series): CalendarSnapshot => ({
    ...snapshot,
    series: { Kurs: of },
    events: [event],
  });
  const wholeSeries = async () =>
    act(async () =>
      void fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Ganze Serie" })),
    );
  const field = (name: string) => within(screen.getByRole("dialog")).getByLabelText<HTMLInputElement>(name);
  const times = () =>
    ["Beginn", "Beginn, Uhrzeit", "Ende", "Ende, Uhrzeit"].map((name) => field(name).value);
  const form = (...expected: string[]) => {
    expect(field("Ganze Serie").checked).toBe(true);
    expect(times()).toEqual(expected);
    expect(sendChange).not.toHaveBeenCalled();
  };

  it("gets only the longer length, in the form", async () => {
    show("week", withCourse(changed.event));
    await drag(handle(key), spot("2026-12-30", 15), spot("2026-12-30", 16));
    await wholeSeries();
    form("2026-12-23", "10:00", "2026-12-23", "12:00");
  });

  it("gets only the difference of a move on the same day", async () => {
    show("week", withCourse(changed.event));
    await drag(entry(key), spot("2026-12-30", 14.5), spot("2026-12-30", 16.5));
    await wholeSeries();
    form("2026-12-23", "12:00", "2026-12-23", "13:00");
  });

  it("gets the days and the time of a move to another day", async () => {
    show("week", withCourse(changed.event));
    await drag(entry(key), spot("2026-12-30", 14.5), spot("2026-12-31", 13.5));
    await wholeSeries();
    form("2026-12-24", "09:00", "2026-12-24", "10:00");
  });

  it("opens the form if a clock change had shifted the dragged one", async () => {
    // Not changed by the user, but not at the time of the series.
    show("week", withCourse(occurrence(moved).event));
    await drag(entry(key), spot("2026-12-30", 14.5), spot("2026-12-30", 16.5));
    await wholeSeries();
    form("2026-12-23", "12:00", "2026-12-23", "13:00");
  });

  it("opens with its own values if too little would be left", async () => {
    const long = timed("Kurs", "2026-12-30T14:00", "2026-12-30T18:00");
    show("week", withCourse(occurrence(long, true).event));
    await drag(handle(key), spot("2026-12-30", 18), spot("2026-12-30", 15));
    await wholeSeries();
    form("2026-12-23", "10:00", "2026-12-23", "11:00");
  });

  it("opens a timed series with its own values for an all-day exception", async () => {
    const event = { ...allDay("Kurs", "2026-12-30"), occurrenceDate: "2026-12-30", changed: true };
    show("week", withCourse(event));
    const bar = () => document.querySelector(`[data-drop-day] [data-event="${key}"]`)!;
    await drag(bar(), { clientX: 250, clientY: 2050 }, { clientX: 350, clientY: 2050 });
    await wholeSeries();
    form("2026-12-23", "10:00", "2026-12-23", "11:00");
  });

  it("opens an all-day series with its own values for a timed exception", async () => {
    const days = { ...allDay("Kurs", "2026-12-23"), recurrenceRule: "FREQ=WEEKLY" };
    show("week", withCourse(changed.event, days));
    await drag(entry(key), spot("2026-12-30", 14.5), spot("2026-12-30", 16.5));
    await wholeSeries();
    expect(field("Ganze Serie").checked).toBe(true);
    expect(field("Beginn").value).toBe("2026-12-23");
    expect(sendChange).not.toHaveBeenCalled();
  });

  it("says that the series changed, not where the occurrence is", async () => {
    answer(ok);
    show();
    await drag(handle(key), spot("2026-12-30", 11), spot("2026-12-30", 12));
    await wholeSeries();
    expect(sent()).toMatchObject({
      type: "update",
      input: { start: "2026-12-23T10:00", end: "2026-12-23T12:00" },
    });
    expect(screen.getByText("Dauer der Serie „Kurs“ geändert")).toBeDefined();
  });
});

describe("clock changes", () => {
  it("shows a start in the repeated hour of the zone of the event as it is saved", async () => {
    vi.setSystemTime(Date.parse("2026-10-31T10:00:00Z"));
    answer(ok);
    const event = timed("Fern", "2026-11-01T14:00Z", "2026-11-01T14:30Z", "America/New_York");
    const week = { from: "2026-10-26", to: "2026-11-01", events: [event], blocks: [], series: {} };
    show("week", { ...snapshot, ...week }, "2026-11-01");
    const column = (hours: number) => ({
      clientX: weekday("2026-11-01") * 100 + 50,
      clientY: hours * 60,
    });
    // 15:00 in Berlin. 07:30 there is the second 01:30 in New York.
    press(entry("Fern"), column(15));
    moveTo(column(7.5));
    // The first 01:30, which the server takes: 06:30 in Berlin. Half an hour
    // later is the repeated hour again, so the end gets the length on the clock.
    expect(preview()).toBe("06:30 – 08:00");
    await release(column(7.5));
    expect(sent()).toMatchObject({
      input: { start: "2026-11-01T01:30", end: "2026-11-01T02:00", timeZone: "America/New_York" },
    });
  });
});

describe("a block in the repeated hour", () => {
  it("keeps its length, also in the preview, which keeps a height", async () => {
    vi.setSystemTime(Date.parse("2026-10-24T10:00:00Z"));
    answerBlock();
    const early = { ...block, startsAt: at("2026-10-25", "00:00"), endsAt: at("2026-10-25", "01:00") };
    const week = { from: "2026-10-19", to: "2026-10-25", events: [], blocks: [early], series: {} };
    show("week", { ...snapshot, ...week }, "2026-10-25");
    const column = (hours: number) => ({
      clientX: weekday("2026-10-25") * 100 + 50,
      clientY: hours * 60,
    });
    press(entry("block"), column(0.5));
    moveTo(column(2.5));
    // One hour after 02:00 is 02:00 again, in its second pass.
    expect(preview()).toBe("02:00 – 02:00");
    expect(document.querySelector<HTMLElement>("[data-preview]")!.style.height).toBe("calc(0.5 * var(--hour))");
    await release(column(2.5));
    expect(sentBlock()).toMatchObject({ input: { start: "2026-10-25T02:00" } });
    expect(sentBlock()).not.toHaveProperty("input.minutes");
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
    expect(sendChange).not.toHaveBeenCalled();
    nav.remove();
  });
});

describe("the question after the drop", () => {
  it("opens the form without the messages that were there", async () => {
    answer({ status: "offline" });
    show();
    await drag(entry("Termin"), spot(monday, 9.5), spot(monday, 12));
    const message = /„Termin“ wurde vielleicht nicht gespeichert/;
    expect(screen.getByText(message)).toBeDefined();
    await drag(entry("Kurs@2026-12-30"), spot("2026-12-30", 10.5), spot("2026-12-31", 12.5));
    expect(screen.queryByText(message)).toBeNull();
    await act(async () =>
      void fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Ganze Serie" })),
    );
    expect(screen.queryByText(message)).toBeNull();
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

  it("moves an all-day bar relative to the day that was grabbed", async () => {
    answer(ok);
    show();
    await drag(bar("2026-12-30"), above("2026-12-30"), above("2027-01-01"));
    expect(sent()).toMatchObject({ input: { startDate: "2026-12-31", endDate: "2027-01-01" } });
  });

  it("counts the day that was grabbed once, at the press", async () => {
    answer(ok);
    show();
    const cellOfBar = bar("2026-12-30").closest<HTMLElement>("[data-drop-day]")!;
    press(bar("2026-12-30"), above("2026-12-30"));
    moveTo(above("2026-12-31"));
    cellOfBar.dataset.dropDay = "2026-12-28";
    moveTo(above("2027-01-01"));
    cellOfBar.dataset.dropDay = "2026-12-30";
    await release(above("2027-01-01"));
    expect(sent()).toMatchObject({ input: { startDate: "2026-12-31" } });
  });

  it("keeps the time of an event in the month", async () => {
    answer(ok);
    show("month");
    const event = document.querySelector('[data-drop-day] [data-event="Termin"]')!;
    await drag(event, cell(monday), cell("2026-12-31"));
    expect(sent()).toMatchObject({ input: { start: "2026-12-31T09:00", end: "2026-12-31T10:00" } });
  });
});

describe("in other sizes", () => {
  it.each([
    [-3, "11:00 – 12:00"],
    [3, "11:00 – 12:00"],
  ])("lands at the same time in size %i", async (zoom, text) => {
    answer(ok);
    show("week", snapshot, "2026-12-31", zoom);
    press(entry("Termin"), spot(monday, 9.5));
    moveTo(spot("2026-12-29", 11.5));
    expect(preview()).toBe(text);
    await release(spot("2026-12-29", 11.5));
    expect(sent()).toMatchObject({
      input: { start: "2026-12-29T11:00", end: "2026-12-29T12:00" },
    });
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
    press(entry("block"), spot("2026-12-29", 8.5), "touch");
    fireEvent.pointerDown(entry("Termin"), { ...second, ...spot(monday, 9.5) });
    await act(async () => void vi.advanceTimersByTime(LONG_PRESS));
    expect(document.querySelector("[data-lifted]")).toBeNull();
  });

  it("keeps a drag that runs when a second finger comes", async () => {
    show();
    press(entry("block"), spot("2026-12-29", 8.5), "touch");
    await act(async () => void vi.advanceTimersByTime(LONG_PRESS));
    fireEvent.pointerDown(entry("Termin"), { ...second, ...spot(monday, 9.5) });
    expect(document.querySelector("[data-lifted]")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
  });
});
