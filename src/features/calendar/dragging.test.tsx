// @vitest-environment jsdom
// Dragging on the calendar page. jsdom has no layout, so the boxes are made up:
// a day of the axis is 100 px wide and a minute 1 px high, a day above it or in
// the month is a box of its own.
import { act, fireEvent, screen, within } from "@testing-library/react";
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
import { allDay, occurrence, timed } from "./test-events";
import type { CalendarSnapshot, CalendarView as View } from "./types";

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
beforeEach(() => {
  vi.useFakeTimers({ now });
  window.innerHeight = 5000;
  month = false;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const data = (this as HTMLElement).dataset;
    if (data.day) return rect(dayNumber(data.day) * 100, 0, 100, 1440);
    if (data.dropDay) {
      // The month starts on 30 November.
      const index = dayNumber(data.dropDay) + 28;
      return month
        ? rect((index % 7) * 100, Math.floor(index / 7) * 100, 100, 100)
        : rect(dayNumber(data.dropDay) * 100, 2000, 100, 100);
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

function show(view: View = "week") {
  month = view === "month";
  const data = month ? { ...snapshot, from: "2026-11-30" } : snapshot;
  renderWithMessages(
    <ChangesProvider>
      <PlanningProvider>
        <CalendarProvider>
          <CalendarView snapshot={data} address={{ view, date: "2026-12-31" }} followsToday={false} now={now} />
        </CalendarProvider>
      </PlanningProvider>
    </ChangesProvider>,
  );
}

const entry = (key: string) => document.querySelector<HTMLElement>(`[data-event="${key}"]`)!;
const handle = (key: string) =>
  entry(key).closest("li")!.querySelector<HTMLElement>("[data-resize]")!;
/** The middle of the day, at a time. */
const spot = (date: string, hours: number) => ({
  clientX: dayNumber(date) * 100 + 50,
  clientY: hours * 60,
});
const press = (element: Element, point: object, pointerType = "mouse") =>
  fireEvent.pointerDown(element, { button: 0, pointerId: 1, pointerType, ...point });
const moveTo = (point: object) =>
  act(() => void fireEvent.pointerMove(window, { pointerId: 1, ...point }));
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

  it("keeps the time of an event in the month", async () => {
    answer(ok);
    show("month");
    const event = document.querySelector('[data-drop-day] [data-event="Termin"]')!;
    await drag(event, cell(monday), cell("2026-12-31"));
    expect(sent()).toMatchObject({ input: { start: "2026-12-31T09:00", end: "2026-12-31T10:00" } });
  });
});
