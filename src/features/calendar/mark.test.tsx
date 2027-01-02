// @vitest-environment jsdom
// Dragging over free time, which marks it for a new entry. jsdom has no layout,
// so the axis is made up: a minute is 1 px high, and starts at the top.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { PlanningProvider } from "@/features/planning/planning-provider";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import { LONG_PRESS } from "@/lib/pointer-drag";
import { renderWithMessages } from "@/test/render";

import { loadCalendar } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { markedRange } from "./drag-math";
import { timed } from "./test-events";
import { resetZoom, ZoomProvider } from "./use-zoom";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn(), sendChange: vi.fn() }));
const { sendTask, loadSnapshot } = vi.hoisted(() => ({ sendTask: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("@/features/planning/api", () => ({ sendBlock: vi.fn(), loadBlockTask: vi.fn() }));
vi.mock("@/features/tasks/api", () => ({ loadSnapshot, sendChange: sendTask }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

const now = Date.parse("2026-12-31T13:00:00Z");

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
    const height = (this as HTMLElement).dataset.day ? 1440 : 3000;
    return { left: 0, top: 0, right: 2000, bottom: height, width: 2000, height } as DOMRect;
  });
  vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
  loadSnapshot.mockResolvedValue({ status: "offline" });
});
afterEach(() => {
  fireEvent.pointerUp(window, { pointerId: 1 });
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function show(
  day = "2026-12-31",
  view: "day" | "3days" | "week" = "day",
  /** The day of the axis that is returned. */
  of = day,
) {
  renderWithMessages(
    <ChangesProvider>
      <PlanningProvider>
        <TasksProvider>
          <CalendarProvider>
            <ZoomProvider initial={0}>
              <CalendarView
                snapshot={{
                  readAt: now,
                  from: view === "week" ? "2026-12-28" : day,
                  to: view === "day" ? day : "2027-01-03",
                  timeZone: "Europe/Berlin",
                  series: {},
                  events: [timed("Termin", `${day}T09:00`, `${day}T10:00`)],
                  tasks: [],
                }}
                address={{ view, date: day }}
                followsToday={false}
                now={now}
              />
            </ZoomProvider>
          </CalendarProvider>
        </TasksProvider>
      </PlanningProvider>
    </ChangesProvider>,
  );
  return document.querySelector<HTMLElement>(`[data-axis][data-day="${of}"]`)!;
}

const at = (hours: number) => ({ clientX: 50, clientY: hours * 60 });
const press = (element: Element, hours: number, more: object = {}) =>
  fireEvent.pointerDown(element, {
    button: 0,
    pointerId: 1,
    pointerType: "mouse",
    ...at(hours),
    ...more,
  });
const move = (hours: number, more: object = {}) =>
  act(() => void fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, ...at(hours), ...more }));
const release = (hours: number) =>
  act(() => {
    fireEvent.pointerUp(window, { pointerId: 1, ...at(hours) });
    // The click that belongs to the release is swallowed for a moment.
    vi.advanceTimersByTime(500);
  });
const marked = () => document.querySelector("[data-preview]")?.textContent ?? null;
const times = () =>
  ["startDate", "startTime", "endTime"].map(
    (name) => screen.getByRole("dialog").querySelector<HTMLInputElement>(`[name="${name}"]`)!.value,
  );
const dragging = () => document.documentElement.hasAttribute("data-dragging-entry");

describe("the marked range", () => {
  it.each([
    [720, 960, 720, 960],
    [960, 720, 720, 960],
    [720, 723, 720, 735],
    [720, 715, 705, 720],
    // At the nearest step: a hair above 16:00 is 16:00, in both directions.
    [957, 1080, 960, 1080],
    [957, 840, 840, 960],
    [984, 840, 840, 990],
    [720, 721, 720, 735],
    [2, 0, 0, 15],
    [1439, 1440, 1425, 1440],
    [1425, 1440, 1425, 1440],
  ])("from %d to %d", (anchor, minute, start, end) => {
    expect(markedRange(anchor, minute)).toEqual({ start, end });
  });
});

describe("dragging over free time", () => {
  it.each([
    ["down", 12.1, 16],
    ["up", 16.1, 12],
  ])("shows the time while dragging %s, and opens the form with it", (_, from, to) => {
    const axis = show();
    press(axis, from);
    move(to);
    expect(marked()).toBe("12:00 – 16:00");
    expect(dragging()).toBe(true);
    release(to);
    expect(times()).toEqual(["2026-12-31", "12:00", "16:00"]);
    expect(dragging()).toBe(false);
    // It stays behind the form, and goes with it.
    expect(marked()).toBe("12:00 – 16:00");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Abbrechen" }));
    expect(marked()).toBeNull();
  });

  it("creates at the marked time with a title and Enter", async () => {
    sendTask.mockResolvedValue({ outcome: { status: "offline" } });
    const axis = show();
    press(axis, 12);
    move(14);
    release(14);
    const dialog = screen.getByRole("dialog");
    const title = dialog.querySelector<HTMLInputElement>('[name="title"]')!;
    expect(document.activeElement).toBe(title);
    expect(
      within(dialog).getByRole("button", { name: "Mehr" }).getAttribute("aria-expanded"),
    ).toBe("false");
    fireEvent.change(title, { target: { value: "Mittag" } });
    await act(async () => {
      fireEvent.submit(title.form!);
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(sendTask.mock.calls[0]![0]).toMatchObject({
      input: { title: "Mittag", dueDate: "2026-12-31", dueTime: "12:00", estimateMinutes: 120 },
    });
  });

  it("reaches to midnight, which is a task with its length", () => {
    const axis = show();
    press(axis, 22);
    move(30);
    release(30);
    expect(times()).toEqual(["2026-12-31", "22:00", "00:00"]);
    expect(screen.getByRole("dialog").textContent).toContain("Endet am 01.01.2027");
    expect(screen.getByRole("dialog").querySelector('[name="projectId"]')).not.toBeNull();
  });

  it("is given up with Escape and with a lost pointer", () => {
    const axis = show();
    press(axis, 12);
    move(14);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(marked()).toBeNull();
    expect(dragging()).toBe(false);
    release(14);
    fireEvent.click(axis, at(14));

    press(axis, 12);
    move(14);
    act(() => void fireEvent.pointerCancel(window, { pointerId: 1 }));
    expect(marked()).toBeNull();
    press(axis, 12);
    move(14);
    move(15, { buttons: 0 });
    expect(marked()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not start with another button or on an entry", () => {
    const axis = show();
    press(axis, 12, { button: 2 });
    move(14);
    release(14);
    expect(marked()).toBeNull();
    press(screen.getByRole("button", { name: /Termin/ }), 9);
    move(14);
    expect(dragging()).toBe(true);
    expect(marked()).not.toMatch(/09:00 – 14:00/);
    fireEvent.keyDown(window, { key: "Escape" });
    press(screen.getByRole("checkbox", { name: "Termin erledigt" }), 9);
    move(14);
    expect(marked()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves a click without movement as it was", () => {
    const axis = show();
    press(axis, 12.6);
    release(12.6);
    fireEvent.click(axis, at(12.6));
    expect(times()).toEqual(["2026-12-31", "12:30", "13:30"]);
    expect(marked()).toBeNull();
  });

  it("starts on touch only after a rest, and then blocks scrolling", () => {
    const axis = show();
    press(axis, 12, { pointerType: "touch", isPrimary: true });
    // A finger that moves at once scrolls.
    move(13, { pointerType: "touch" });
    act(() => void vi.advanceTimersByTime(LONG_PRESS));
    expect(marked()).toBeNull();
    expect(fireEvent.touchMove(window)).toBe(true);
    release(13);

    press(axis, 12, { pointerType: "touch", isPrimary: true });
    act(() => void vi.advanceTimersByTime(LONG_PRESS));
    expect(marked()).toBe("12:00 – 12:15");
    expect(dragging()).toBe(true);
    expect(fireEvent.touchMove(window)).toBe(false);
    move(14, { pointerType: "touch" });
    release(14);
    expect(times()).toEqual(["2026-12-31", "12:00", "14:00"]);
  });

  // The marked times of the clock are kept, and the length is the time that passes.
  it.each([
    ["2027-03-28", 120],
    ["2027-10-31", 240],
  ])("keeps the marked times on %s", async (day, minutes) => {
    sendTask.mockResolvedValue({ outcome: { status: "offline" } });
    const axis = show(day);
    press(axis, 1);
    move(4);
    release(4);
    expect(times()).toEqual([day, "01:00", "04:00"]);
    const dialog = screen.getByRole("dialog");
    fireEvent.change(dialog.querySelector('[name="title"]')!, { target: { value: "Nacht" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(sendTask.mock.calls[0]![0]).toMatchObject({
      input: { dueDate: day, dueTime: "01:00", estimateMinutes: minutes },
    });
  });

  it.each([
    ["week", "2026-12-30"],
    ["3days", "2027-01-01"],
  ] as const)("is on the day of the axis in the view %s", (view, day) => {
    const axis = show("2026-12-31", view, day);
    press(axis, 12);
    move(14);
    release(14);
    expect(times()).toEqual([day, "12:00", "14:00"]);
  });

  it("is given up when a second finger comes or the finger swipes, before the rest is over", () => {
    const axis = show();
    const touch = { pointerType: "touch", isPrimary: true };
    press(axis, 12, touch);
    fireEvent.pointerDown(axis, { pointerId: 2, pointerType: "touch", isPrimary: false, ...at(15) });
    act(() => void vi.advanceTimersByTime(LONG_PRESS));
    expect(marked()).toBeNull();

    press(axis, 12, touch);
    move(12, { pointerType: "touch", clientX: 200 });
    act(() => void vi.advanceTimersByTime(LONG_PRESS));
    release(12);
    expect(marked()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("waits for a pen as for a finger, which can so scroll", () => {
    const axis = show();
    press(axis, 12, { pointerType: "pen" });
    expect(fireEvent.touchMove(window)).toBe(true);
    move(13, { pointerType: "pen" });
    act(() => void vi.advanceTimersByTime(LONG_PRESS));
    expect(marked()).toBeNull();
    release(13);

    press(axis, 12, { pointerType: "pen" });
    act(() => void vi.advanceTimersByTime(LONG_PRESS));
    expect(fireEvent.touchMove(window)).toBe(false);
    move(14, { pointerType: "pen" });
    release(14);
    expect(times()).toEqual(["2026-12-31", "12:00", "14:00"]);
  });
});
