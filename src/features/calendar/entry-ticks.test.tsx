// @vitest-environment jsdom
// Every entry is a task: its check box, and what dragging does with it. jsdom has
// no layout, so the grid is made up: a day is 100 px wide and a minute 1 px high.
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import { updateTaskSchema } from "@/lib/task-input";
import { renderWithMessages } from "@/test/render";

import { loadCalendar } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { task } from "./test-events";
import type { CalendarSnapshot } from "./types";
import { resetZoom, ZoomProvider } from "./use-zoom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/calendar",
}));
vi.mock("./api", () => ({ loadCalendar: vi.fn() }));
const api = vi.hoisted(() => ({ sendChange: vi.fn(), loadSnapshot: vi.fn(), loadTask: vi.fn() }));
vi.mock("@/features/tasks/api", () => api);
const sendUndo = vi.hoisted(() => vi.fn());
vi.mock("@/components/changes/api", () => ({ sendUndo }));

const now = Date.parse("2026-12-31T13:00:00Z");
const monday = "2026-12-28";
const dayNumber = (date: string, first = monday) =>
  (Date.parse(date) - Date.parse(first)) / 86_400_000;
const rect = (x: number, y: number, width: number, height: number) =>
  ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height }) as DOMRect;

const plain = task("Termin", "2026-12-28", { dueTime: "09:00:00", estimateMinutes: 60 });
const short = task("Kurz", "2026-12-28", { dueTime: "12:00:00", estimateMinutes: 15 });
const report = task("Bericht", "2026-12-29", {
  dueTime: "17:00:00",
  estimateMinutes: 60,
  version: 4,
});
const course = task("Kurs", "2026-12-30", {
  dueTime: "10:00:00",
  repeats: true,
  occurrenceDate: "2026-12-30",
});
const chore = task("Müll", "2026-12-31");

const snapshot: CalendarSnapshot = {
  readAt: now,
  from: monday,
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  tasks: [plain, short, report, course, chore],
};

/** Where the days are: the first day of the grid, as it is shown. */
let first = monday;
const unanswered: ((answer: unknown) => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now });
  window.innerHeight = 5000;
  first = monday;
  resetZoom();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const data = (this as HTMLElement).dataset;
    if (data.day) return rect(dayNumber(data.day, first) * 100, 0, 100, 1440);
    if (data.dropDay) return rect(dayNumber(data.dropDay, first) * 100, 2000, 100, 100);
    return rect(0, 0, 2000, 3000);
  });
  vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
  api.sendChange.mockImplementation(
    () => new Promise((done) => unanswered.push(done as (answer: unknown) => void)),
  );
  api.loadSnapshot.mockResolvedValue({ status: "offline" });
});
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
    </ChangesProvider>,
  );

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(20)));
const box = (title: string) => screen.getByRole("checkbox", { name: `${title} erledigt` });
const checked = (title: string) => box(title).getAttribute("aria-checked");
const entry = (key: string) => document.querySelector<HTMLElement>(`[data-event="${key}"]`)!;
const spot = (date: string, hours: number) => ({
  clientX: dayNumber(date, first) * 100 + 50,
  clientY: hours * 60,
});
const inRow = (date: string) => ({ clientX: dayNumber(date, first) * 100 + 50, clientY: 2050 });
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
  const request = api.sendChange.mock.calls[0]![0] as {
    type: string;
    id: string;
    input: Record<string, unknown>;
  };
  if (request.type === "update") {
    expect(updateTaskSchema.safeParse(request.input).error).toBe(undefined);
  }
  return request;
}
const lists = {
  readAt: now + 10,
  meta: { projects: [], tags: [], inboxOpen: 0, timeZone: "Europe/Berlin" },
  lists: {},
};
const saved = { outcome: { status: "ok", changed: true, changeId: "c" }, snapshot: lists };

describe("the check box of an entry", () => {
  it("stands on every entry that is high enough, beside its button", () => {
    show();
    for (const title of ["Termin", "Kurs", "Bericht", "Müll"]) {
      expect(box(title).closest("button:not([role])")).toBeNull();
      expect(checked(title)).toBe("false");
    }
    expect(screen.queryByRole("checkbox", { name: "Kurz erledigt" })).toBeNull();
  });

  it("completes a task at once and opens nothing", async () => {
    show();
    fireEvent.click(box("Bericht"));
    await settle();
    expect(checked("Bericht")).toBe("true");
    expect(sent()).toEqual({ type: "complete", id: "Bericht", input: { expectedVersion: 4 } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("completes only this date of a series", async () => {
    show();
    fireEvent.click(box("Kurs"));
    await settle();
    expect(checked("Kurs")).toBe("true");
    expect(sent()).toMatchObject({
      type: "complete",
      id: "Kurs",
      input: { occurrenceDate: "2026-12-30", expectedVersion: 1 },
    });
  });

  it("can be used on a missed date, which is shown muted", async () => {
    const missed = { ...course, state: "missed" as const };
    show({ ...snapshot, tasks: [missed] });
    expect(entry("Kurs@2026-12-30").closest("[data-drag-box]")!.className).toContain("border-dashed");
    expect(entry("Kurs@2026-12-30").textContent).toContain("verpasst");
    fireEvent.click(box("Kurs"));
    await settle();
    expect(checked("Kurs")).toBe("true");
  });

  it("is unticked again when saving fails", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "offline" } });
    show();
    fireEvent.click(box("Termin"));
    await settle();
    expect(checked("Termin")).toBe("false");
  });

  it("opens a done task again", async () => {
    show({ ...snapshot, tasks: [{ ...report, state: "done" }] });
    expect(checked("Bericht")).toBe("true");
    fireEvent.click(box("Bericht"));
    await settle();
    expect(checked("Bericht")).toBe("false");
    expect(sent()).toMatchObject({ type: "reopen", id: "Bericht" });
  });

  it("does not start a drag", async () => {
    show();
    await drag(box("Bericht"), spot("2026-12-29", 17), spot("2026-12-30", 9));
    expect(api.sendChange).not.toHaveBeenCalled();
  });
});

describe("dragging a task", () => {
  it("loses its time in the row above the axis", async () => {
    show();
    await drag(entry("Bericht"), spot("2026-12-29", 17.5), inRow("2026-12-30"));
    expect(sent().input).toEqual({
      dueDate: "2026-12-30",
      dueTime: null,
      expectedVersion: 4,
    });
  });

  it("moves by days in the row above the axis", async () => {
    show();
    const chip = document.querySelector('[data-drop-day="2026-12-31"] [data-event="Müll"]')!;
    await drag(chip, inRow("2026-12-31"), inRow("2027-01-01"));
    expect(sent().input).toEqual({ dueDate: "2027-01-01", expectedVersion: 1 });
  });

  it("stays where it was moved on days that were read before", async () => {
    api.sendChange.mockResolvedValue(saved);
    show();
    await drag(entry("Bericht"), spot("2026-12-29", 17), spot("2026-12-30", 9));
    // The calendar has not been read again.
    expect(entry("Bericht").textContent).toContain("09:00 – 10:00");
  });

  it.each(["move", "resize"])("goes back with Undo after a %s", async (kind) => {
    api.sendChange.mockResolvedValue(saved);
    sendUndo.mockResolvedValue({
      outcome: { status: "ok", changeId: "u", versions: [] },
      tasks: { ...lists, readAt: now + 20 },
    });
    // What is read after the undo.
    vi.mocked(loadCalendar).mockImplementation(async () => ({ ...snapshot, readAt: now + 30 }));
    show();
    if (kind === "move") {
      await drag(entry("Bericht"), spot("2026-12-29", 17), spot("2026-12-30", 9));
    } else {
      const handle = entry("Bericht").closest("li")!.querySelector("[data-resize]")!;
      await drag(handle, spot("2026-12-29", 18), spot("2026-12-29", 19));
    }
    fireEvent.click(screen.getByRole("button", { name: /Rückgängig/ }));
    await settle();
    expect(sendUndo.mock.calls[0]![0]).toMatchObject({ changeId: "c" });
    expect(entry("Bericht").textContent).toContain("17:00 – 18:00");
  });

  // Also over a change of the clock: by the clock, and with the time that passes.
  it.each([
    ["2027-03-28", "2027-03-22", 180],
    ["2027-10-31", "2027-10-25", 240],
  ])("is moved and resized on %s by the clock", async (day, monday, minutes) => {
    first = monday;
    const night = task("Nacht", day, { dueTime: "01:00:00", estimateMinutes: 60 });
    const week = { ...snapshot, from: monday, to: day, tasks: [night] };
    show(week, "week", day);
    const handle = entry("Nacht").closest("li")!.querySelector("[data-resize]")!;
    await drag(handle, spot(day, 2), spot(day, 4));
    expect(sent().input).toMatchObject({ estimateMinutes: minutes });
  });
});

describe("a task past midnight", () => {
  const night = { ...snapshot, tasks: [{ ...report, dueTime: "23:00:00", estimateMinutes: 120 }] };
  const second = () => document.querySelectorAll<HTMLElement>('[data-event="Bericht"]')[1]!;

  it("is moved by its second part", async () => {
    show(night);
    await drag(second(), spot("2026-12-30", 0.5), spot("2026-12-30", 10.5));
    expect(sent().input).toEqual({
      dueDate: "2026-12-30",
      dueTime: "09:00",
      expectedVersion: 4,
    });
  });

  it.each([
    ["later", "2026-12-30", 2, 180],
    ["back over midnight", "2026-12-29", 23.5, 30],
  ])("is resized at its second part, %s", async (_, day, hours, estimateMinutes) => {
    show(night);
    const edge = second().closest("li")!.querySelector("[data-resize]")!;
    await drag(edge, spot("2026-12-30", 1), spot(day, hours));
    expect(sent().input).toEqual({ estimateMinutes, expectedVersion: 4 });
  });
});
