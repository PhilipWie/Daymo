// @vitest-environment jsdom
// Check boxes, opening and dragging of the entries, with the providers of the
// app and a mocked server. jsdom has no layout, so the boxes are made up: a day
// is 100 px wide and a minute 1 px high.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { sendUndo } from "@/components/changes/api";
import { ChangesProvider } from "@/components/changes/changes-provider";
import { PlanningProvider } from "@/features/planning/planning-provider";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import type { Snapshot, TaskView } from "@/features/tasks/types";
import { updateTaskSchema } from "@/lib/task-input";
import { renderWithMessages } from "@/test/render";

import { loadCalendar, sendChange } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { dueTask, occurrence, timed } from "./test-events";
import { resetZoom, ZoomProvider } from "./use-zoom";
import type { CalendarSnapshot } from "./types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn(), sendChange: vi.fn() }));
const { sendBlock, loadBlockTask, sendTask, loadSnapshot } = vi.hoisted(() => ({
  sendBlock: vi.fn(),
  loadBlockTask: vi.fn(),
  sendTask: vi.fn(),
  loadSnapshot: vi.fn(),
}));
vi.mock("@/features/planning/api", () => ({ sendBlock, loadBlockTask }));
vi.mock("@/features/tasks/api", () => ({ loadSnapshot, sendChange: sendTask }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

const now = Date.parse("2026-12-31T13:00:00Z");
const monday = "2026-12-28";
const dayNumber = (date: string) => (Date.parse(date) - Date.parse(monday)) / 86_400_000;
const rect = (x: number, y: number, width: number, height: number) =>
  ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height }) as DOMRect;

const course = occurrence(timed("Kurs", "2026-12-30T10:00", "2026-12-30T11:00"));
const report = {
  ...dueTask("Bericht", "2026-12-29", "17:00:00"),
  version: 4,
  estimateMinutes: 60,
  repeats: true,
};

const snapshot: CalendarSnapshot = {
  readAt: now,
  from: monday,
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: { Kurs: course.series },
  events: [
    timed("Termin", "2026-12-28T09:00", "2026-12-28T10:00"),
    timed("Kurz", "2026-12-28T12:00", "2026-12-28T12:15"),
    course.event,
  ],
  tasks: [report, dueTask("Müll", "2026-12-31")],
  blocks: [
    {
      id: "block",
      taskId: "Planen",
      title: "Planen",
      startsAt: "2026-12-30T13:00:00.000Z",
      endsAt: "2026-12-30T13:15:00.000Z",
      version: 1,
      taskVersion: 7,
      completed: false,
      priority: "none",
      parentId: null,
      recurrenceRule: null,
      projectId: null,
      projectName: null,
      projectColor: null,
    },
  ],
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  vi.useFakeTimers({ now });
  window.innerHeight = 5000;
  resetZoom();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const data = (this as HTMLElement).dataset;
    if (data.day) return rect(dayNumber(data.day) * 100, 0, 100, 1440);
    if (data.dropDay) return rect(dayNumber(data.dropDay) * 100, 2000, 100, 100);
    return rect(0, 0, 2000, 3000);
  });
  vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
  // No answer until the test is over, as the queue is that of the whole tab.
  const later = () =>
    new Promise<never>((done) => unanswered.push(done as (answer: unknown) => void));
  vi.mocked(sendChange).mockImplementation(later);
  sendTask.mockImplementation(later);
  loadBlockTask.mockResolvedValue({ status: "offline" });
  loadSnapshot.mockResolvedValue({ status: "offline" });
});
const unanswered: ((answer: unknown) => void)[] = [];
afterEach(async () => {
  fireEvent.pointerUp(window, { pointerId: 1 });
  while (unanswered.length) {
    await act(async () => {
      unanswered.shift()!({ outcome: { status: "offline" } });
      await vi.advanceTimersByTimeAsync(20);
    });
  }
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const show = (shown = snapshot, view: "week" | "month" = "week", date = "2026-12-31") =>
  renderWithMessages(
    <ChangesProvider>
      <PlanningProvider>
        <TasksProvider>
          <CalendarProvider>
            <ZoomProvider initial={0}>
              <CalendarView
                snapshot={shown}
                address={{ view, date }}
                followsToday={false}
                now={now}
              />
            </ZoomProvider>
          </CalendarProvider>
        </TasksProvider>
      </PlanningProvider>
    </ChangesProvider>,
  );

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(20)));
const box = (title: string) => screen.getByRole("checkbox", { name: `${title} erledigt` });
const checked = (title: string) => box(title).getAttribute("aria-checked");
const entry = (key: string) => document.querySelector<HTMLElement>(`[data-event="${key}"]`)!;
const spot = (date: string, hours: number) => ({
  clientX: dayNumber(date) * 100 + 50,
  clientY: hours * 60,
});
const inRow = (date: string) => ({ clientX: dayNumber(date) * 100 + 50, clientY: 2050 });
async function drag(element: Element, from: object, to: object) {
  fireEvent.pointerDown(element, { button: 0, pointerId: 1, pointerType: "mouse", ...from });
  act(() => void fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, ...to }));
  await act(async () => {
    fireEvent.pointerUp(window, { pointerId: 1, ...to });
    await vi.advanceTimersByTimeAsync(20);
  });
}
/** The first request of the tasks, which the server would take. */
function sent() {
  const request = sendTask.mock.calls[0]![0] as { type: string; id: string; input: object };
  if (request.type === "update") expect(updateTaskSchema.safeParse(request.input).error).toBe(undefined);
  return request;
}

describe("the check box of an entry", () => {
  it("stands on every entry that is high enough, beside its button", () => {
    show();
    for (const title of ["Termin", "Kurs", "Bericht", "Müll"]) {
      expect(box(title).closest("button:not([role])")).toBeNull();
      expect(checked(title)).toBe("false");
    }
    expect(screen.queryByRole("checkbox", { name: "Kurz erledigt" })).toBeNull();
    expect(entry("Bericht").textContent).toContain("Aufgabe: Bericht");
  });

  it.each([
    ["Termin", { type: "complete", id: "Termin", input: { expectedVersion: 1 } }],
    ["Kurs", { type: "completeOccurrence", id: "Kurs", date: "2026-12-30" }],
  ])("completes %s at once and opens nothing", async (title, request) => {
    show();
    fireEvent.click(box(title));
    await settle();
    expect(checked(title)).toBe("true");
    expect(vi.mocked(sendChange).mock.calls[0]![0]).toMatchObject(request);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["Bericht", 4],
    ["Müll", 1],
  ])("completes the task %s through the queue of the tasks", async (title, version) => {
    show();
    fireEvent.click(box(title));
    await settle();
    expect(checked(title)).toBe("true");
    expect(sent()).toMatchObject({
      type: "complete",
      id: title,
      input: { expectedVersion: version },
    });
    expect(loadBlockTask).not.toHaveBeenCalled();
  });

  it("is unticked again when saving fails", async () => {
    vi.mocked(sendChange).mockResolvedValue({ outcome: { status: "offline" } });
    sendTask.mockResolvedValue({ outcome: { status: "offline" } });
    show();
    fireEvent.click(box("Termin"));
    await settle();
    fireEvent.click(box("Bericht"));
    await settle();
    expect(checked("Termin")).toBe("false");
    expect(checked("Bericht")).toBe("false");
  });

  it("does not start a drag", async () => {
    show();
    await drag(box("Bericht"), spot("2026-12-29", 17), spot("2026-12-30", 9));
    expect(sendTask).not.toHaveBeenCalled();
    expect(sendChange).not.toHaveBeenCalled();
  });
});

describe("the form of an entry without room for a check box", () => {
  const press = async (name: string) => {
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name }));
    await settle();
  };

  it("completes an event", async () => {
    show();
    fireEvent.click(entry("Kurz"));
    await press("Mehr");
    await press("Als erledigt markieren");
    expect(vi.mocked(sendChange).mock.calls[0]![0]).toMatchObject({ type: "complete", id: "Kurz" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(entry("Kurz").textContent).toContain(", erledigt");
  });

  it("keeps unsaved input when the tick fails", async () => {
    vi.mocked(sendChange).mockResolvedValue({ outcome: { status: "offline" } });
    show();
    fireEvent.click(entry("Kurz"));
    const title = () => within(screen.getByRole("dialog")).getByLabelText<HTMLInputElement>("Titel");
    fireEvent.change(title(), { target: { value: "Anders" } });
    await press("Mehr");
    await press("Als erledigt markieren");
    expect(title().value).toBe("Anders");
    expect(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Als erledigt markieren" }),
    ).toBeTruthy();
  });

  it("completes the task of a block", async () => {
    show();
    expect(screen.queryByRole("checkbox", { name: "Planen erledigt" })).toBeNull();
    fireEvent.click(entry("block"));
    await press("Als erledigt markieren");
    expect(sent()).toMatchObject({
      type: "complete",
      id: "Planen",
      input: { expectedVersion: 7 },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a due task", () => {
  it("is opened where it is", async () => {
    show();
    fireEvent.click(entry("Bericht"));
    await settle();
    expect(loadBlockTask).toHaveBeenCalledWith("Bericht");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("opens with title and project, and the rest under More", async () => {
    const item: TaskView = {
        id: "Bericht",
        title: "Bericht",
        notes: "",
        priority: "none",
        status: "open",
        dueDate: "2026-12-29",
        dueTime: "17:00",
        estimateMinutes: 60,
        recurrenceRule: null,
        recurrenceStart: null,
        projectId: null,
        parentId: null,
        tags: [],
        subtasks: [],
        position: 1,
        createdAt: "2026-12-01T00:00:00Z",
        version: 4,
    };
    // As the server answers, with the list that has the task.
    loadBlockTask.mockResolvedValue({
      task: item,
      snapshot: {
        readAt: now + 1,
        meta: { projects: [], tags: [], inboxOpen: 0, timeZone: "Europe/Berlin" },
        lists: { inbox: { open: [item], completed: [], completedTotal: 0 } },
      },
    });
    show();
    fireEvent.click(entry("Bericht"));
    await settle();
    const dialog = screen.getByRole("dialog");
    const field = (name: string) => dialog.querySelector(`[name="${name}"]`)!;
    for (const name of ["title", "projectId"]) {
      expect(field(name).closest("[hidden]")).toBeNull();
    }
    for (const name of ["dueDate", "dueTime", "estimateMinutes", "notes", "priority"]) {
      expect(field(name).closest("[hidden]")).not.toBeNull();
    }
    const more = within(dialog).getByRole("button", { name: "Mehr" });
    expect(more.getAttribute("aria-describedby")).toBeTruthy();
    const line = document.getElementById(more.getAttribute("aria-describedby")!)!;
    expect(line.textContent).toBe("Di., 29. Dez., 17:00–18:00");
    fireEvent.click(more);
    expect(field("notes").closest("[hidden]")).toBeNull();
    for (const name of ["Als erledigt markieren", "In den Papierkorb", "Speichern"]) {
      expect(within(dialog).getByRole("button", { name })).toBeTruthy();
    }

    // What was typed under More stays, closed and after a failed save.
    fireEvent.change(field("notes"), { target: { value: "Belege" } });
    fireEvent.click(more);
    sendTask.mockResolvedValue({ outcome: { status: "offline" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await settle();
    expect(sent()).toMatchObject({ type: "update", id: "Bericht", input: { notes: "Belege" } });
    expect((field("notes") as HTMLTextAreaElement).value).toBe("Belege");
    expect(within(dialog).getByRole("alert")).toBeTruthy();
  });

  it("gets another date and time by moving, and never restarts its series", async () => {
    show();
    await drag(entry("Bericht"), spot("2026-12-29", 17), spot("2026-12-30", 9));
    expect(sent()).toEqual({
      type: "update",
      id: "Bericht",
      input: { dueDate: "2026-12-30", dueTime: "09:00", expectedVersion: 4 },
    });
    expect(entry("Bericht").textContent).toContain("09:00 – 10:00");
  });

  it("gets another estimate at its lower edge", async () => {
    show();
    const handle = entry("Bericht").closest("li")!.querySelector("[data-resize]")!;
    await drag(handle, spot("2026-12-29", 18), spot("2026-12-29", 19.5));
    expect(sent()).toMatchObject({ input: { estimateMinutes: 150, expectedVersion: 4 } });
  });

  it("loses its time in the row above the axis", async () => {
    show();
    await drag(entry("Bericht"), spot("2026-12-29", 17), inRow("2026-12-31"));
    expect(sent()).toMatchObject({ input: { dueDate: "2026-12-31", dueTime: null } });
  });

  it("gets a time from the row above the axis", async () => {
    show();
    await drag(entry("Müll"), inRow("2026-12-31"), spot("2027-01-01", 8));
    expect(sent()).toMatchObject({
      id: "Müll",
      input: { dueDate: "2027-01-01", dueTime: "08:00" },
    });
  });

  it("moves by days in the row above the axis", async () => {
    show();
    await drag(entry("Müll"), inRow("2026-12-31"), inRow("2027-01-02"));
    expect(sent()).toMatchObject({ input: { dueDate: "2027-01-02", dueTime: null } });
  });

  it("shows where it will be while it is dragged", async () => {
    show();
    fireEvent.pointerDown(entry("Müll"), {
      button: 0,
      pointerId: 1,
      pointerType: "mouse",
      ...inRow("2026-12-31"),
    });
    act(() => void fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, ...spot("2027-01-01", 8) }));
    expect(document.querySelector("[data-preview]")!.textContent).toBe("08:00 – 08:30");
    fireEvent.keyDown(window, { key: "Escape" });
  });

  it("goes back when saving fails", async () => {
    sendTask.mockResolvedValue({ outcome: { status: "offline" } });
    show();
    await drag(entry("Bericht"), spot("2026-12-29", 17), spot("2026-12-30", 9));
    expect(entry("Bericht").textContent).toContain("17:00 – 18:00");
  });

  it("stays where it was moved on days that were read before", async () => {
    const item: TaskView = {
      id: "Bericht",
      title: "Bericht",
      notes: "",
      priority: "none",
      status: "open",
      dueDate: "2026-12-30",
      dueTime: "09:00",
      estimateMinutes: 60,
      recurrenceRule: "FREQ=WEEKLY",
      recurrenceStart: "2026-12-29",
      projectId: null,
      parentId: null,
      tags: [],
      subtasks: [],
      position: 1,
      createdAt: "2026-12-01T00:00:00Z",
      version: 5,
    };
    const lists: Snapshot = {
      readAt: now + 1,
      meta: { projects: [], tags: [], inboxOpen: 0, timeZone: "Europe/Berlin" },
      lists: {},
    };
    sendTask.mockResolvedValue({
      outcome: { status: "ok", item, changed: true, changeId: "c", versions: [] },
      snapshot: lists,
    });
    show();
    await drag(entry("Bericht"), spot("2026-12-29", 17), spot("2026-12-30", 9));
    // The calendar has not been read again.
    expect(entry("Bericht").textContent).toContain("09:00 – 10:00");
  });
});

describe("a due task, further", () => {
  it("keeps its time when it is dragged to another day of the month", async () => {
    // The grid of December starts in November.
    show({ ...snapshot, from: "2026-11-30" }, "month");
    await drag(entry("Bericht"), inRow("2026-12-29"), inRow("2026-12-30"));
    expect(sent()).toEqual({
      type: "update",
      id: "Bericht",
      input: { dueDate: "2026-12-30", dueTime: "17:00", expectedVersion: 4 },
    });
  });

  /** A week with a clock change, with the task the day before at 10:00 and on it at 01:00. */
  const around = (day: string, before: string, from: string, to: string): CalendarSnapshot => ({
    ...snapshot,
    from,
    to,
    series: {},
    events: [],
    blocks: [],
    tasks: [
      { ...report, id: "Früher", title: "Früher", dueDate: before, dueTime: "10:00:00" },
      { ...report, dueDate: day, dueTime: "01:00:00" },
    ],
  });
  const week = (date: string, hours: number, first: string) => ({
    clientX: ((Date.parse(date) - Date.parse(first)) / 86_400_000) * 100 + 50,
    clientY: hours * 60,
  });

  it.each([
    ["2027-03-28", "2027-03-27", "2027-03-22", 120],
    ["2027-10-31", "2027-10-30", "2027-10-25", 240],
  ])("is moved and resized on %s by the clock", async (day, before, first, minutes) => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const data = (this as HTMLElement).dataset;
      if (!data.day) return rect(0, 0, 2000, 3000);
      return rect(week(data.day, 0, first).clientX - 50, 0, 100, 1440);
    });
    show(around(day, before, first, day), "week", day);
    const handle = entry("Bericht").closest("li")!.querySelector("[data-resize]")!;
    // It is an hour from 01:00, and its end is dragged to 04:00 on the clock.
    const end = day === "2027-03-28" ? 3 : 2;
    await drag(handle, week(day, end, first), week(day, end + (4 - end), first));
    expect(sent()).toMatchObject({ id: "Bericht", input: { estimateMinutes: minutes } });
    await act(async () => {
      unanswered.shift()!({ outcome: { status: "offline" } });
      await vi.advanceTimersByTimeAsync(20);
    });
    sendTask.mockClear();
    await drag(entry("Früher"), week(before, 10, first), week(day, 9, first));
    expect(sent()).toMatchObject({ id: "Früher", input: { dueDate: day, dueTime: "09:00" } });
    expect(entry("Früher").textContent).toContain("09:00 – 10:00");
  });

  it.each(["move", "resize"])("goes back with Undo after a %s", async (kind) => {
    const item = { ...report, dueTime: "17:00", status: "open" };
    sendTask.mockResolvedValue({
      outcome: { status: "ok", item, changed: true, changeId: "c", versions: [] },
    });
    vi.mocked(sendUndo).mockResolvedValue({
      outcome: { status: "ok", changeId: "u", versions: [] },
      tasks: { readAt: now + 10, meta: { projects: [], tags: [], inboxOpen: 0, timeZone: "Europe/Berlin" }, lists: {} },
    } as Awaited<ReturnType<typeof sendUndo>>);
    show();
    if (kind === "move") {
      await drag(entry("Bericht"), spot("2026-12-29", 17), spot("2026-12-30", 9));
    } else {
      const handle = entry("Bericht").closest("li")!.querySelector("[data-resize]")!;
      await drag(handle, spot("2026-12-29", 18), spot("2026-12-29", 19));
    }
    fireEvent.click(screen.getByRole("button", { name: /Rückgängig/ }));
    await settle();
    expect(vi.mocked(sendUndo).mock.calls[0]![0]).toMatchObject({ changeId: "c" });
    expect(entry("Bericht").textContent).toContain("17:00 – 18:00");
  });

  it("shows the next repetition after it was ticked", async () => {
    const next = { ...report, id: "Nächster", title: "Nächster", dueDate: "2027-01-01" };
    vi.mocked(loadCalendar).mockResolvedValue({
      ...snapshot,
      readAt: now + 10,
      tasks: [{ ...report, completed: true }, next, snapshot.tasks[1]!],
    });
    sendTask.mockResolvedValue({
      outcome: {
        status: "ok",
        item: { ...report, dueTime: "17:00", status: "completed", version: 5 },
        changed: true,
        changeId: "c",
        versions: [],
        nextOccurrence: { id: "Nächster", dueDate: "2027-01-01", outcome: "created" },
      },
    });
    show();
    fireEvent.click(box("Bericht"));
    await settle();
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
    expect(checked("Bericht")).toBe("true");
    expect(entry("Nächster")).not.toBeNull();
  });
});

describe("a due task past midnight", () => {
  const night: CalendarSnapshot = {
    ...snapshot,
    tasks: [{ ...report, dueTime: "23:00:00", estimateMinutes: 120 }],
  };
  const second = () => document.querySelectorAll<HTMLElement>('[data-event="Bericht"]')[1]!;
  const edge = () => second().closest("li")!.querySelector("[data-resize]")!;

  it("is moved by its second part", async () => {
    show(night);
    await drag(second(), spot("2026-12-30", 0.5), spot("2026-12-30", 10.5));
    expect(sent()).toEqual({
      type: "update",
      id: "Bericht",
      input: { dueDate: "2026-12-30", dueTime: "09:00", expectedVersion: 4 },
    });
  });

  it.each([
    ["later", "2026-12-30", 2, 180],
    ["back over midnight", "2026-12-29", 23.5, 30],
  ])("is resized at its second part, %s", async (_, day, hours, estimateMinutes) => {
    show(night);
    await drag(edge(), spot("2026-12-30", 1), spot(day, hours));
    expect(sent()).toEqual({
      type: "update",
      id: "Bericht",
      input: { estimateMinutes, expectedVersion: 4 },
    });
  });

  it("is moved by days from its second day in the month", async () => {
    show({ ...night, from: "2026-11-30" }, "month");
    const there = document.querySelector('[aria-labelledby="month-2026-12-30"]')!;
    const part = there.querySelector('[data-event="Bericht"]')!;
    await drag(part, inRow("2026-12-30"), inRow("2026-12-31"));
    expect(sent()).toEqual({
      type: "update",
      id: "Bericht",
      input: { dueDate: "2026-12-30", dueTime: "23:00", expectedVersion: 4 },
    });
  });
});

describe("opening again by the check box", () => {
  const done = <Item,>(item: Item) => ({ ...item, completed: true });
  const all: CalendarSnapshot = {
    ...snapshot,
    events: [
      done(timed("Termin", "2026-12-28T09:00", "2026-12-28T10:00")),
      done(course.event),
    ],
    tasks: [done(report)],
    blocks: [{ ...snapshot.blocks![0]!, endsAt: "2026-12-30T14:00:00.000Z", completed: true }],
  };

  it.each([
    ["Termin", () => vi.mocked(sendChange), { type: "reopen", id: "Termin" }],
    ["Kurs", () => vi.mocked(sendChange), { type: "reopenOccurrence", date: "2026-12-30" }],
    ["Planen", () => sendTask, { type: "reopen", id: "Planen" }],
    ["Bericht", () => sendTask, { type: "reopen", id: "Bericht" }],
  ])("opens %s again", async (title, api, request) => {
    show(all);
    expect(checked(title)).toBe("true");
    fireEvent.click(box(title));
    await settle();
    expect(checked(title)).toBe("false");
    expect(api().mock.calls[0]![0]).toMatchObject(request);
  });
});
