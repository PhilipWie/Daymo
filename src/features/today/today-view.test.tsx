// @vitest-environment jsdom
// The Today view with the providers of the app and a mocked server.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { CalendarProvider } from "@/features/calendar/calendar-provider";
import type { CalendarSnapshot, EventView } from "@/features/calendar/types";
import { FocusProvider } from "@/features/focus/focus-provider";
import type { FocusSnapshot } from "@/features/focus/state";
import { PlanningProvider } from "@/features/planning/planning-provider";
import type { BlockView } from "@/features/planning/types";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import type { Snapshot, TaskView } from "@/features/tasks/types";
import { instantOf } from "@/lib/due-date";
import { renderWithMessages } from "@/test/render";

import { TodayView } from "./today-view";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));
// Mocked without imports of them, which only their own features may have.
const { sendTask, loadSnapshot } = vi.hoisted(() => ({
  sendTask: vi.fn(),
  loadSnapshot: vi.fn(),
}));
vi.mock("@/features/tasks/api", () => ({ loadSnapshot, sendChange: sendTask }));
vi.mock("@/features/calendar/api", () => ({
  loadCalendar: vi.fn(async () => ({ status: "offline" })),
  sendChange: vi.fn(),
}));
vi.mock("@/features/focus/api", () => ({
  loadFocus: vi.fn(async () => ({ status: "offline" })),
  loadTotal: vi.fn(async () => ({ total: 0 })),
  sendFocus: vi.fn(),
}));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

const zone = "Europe/Berlin";
const day = "2027-05-03";
const at = (time: string) => instantOf(day, time, zone).toISOString();
const now = Date.parse(at("12:00"));

const task = (title: string, values: Partial<TaskView> = {}): TaskView => ({
  id: title,
  title,
  notes: "",
  priority: "none",
  status: "open",
  dueDate: day,
  dueTime: null,
  recurrenceRule: null,
  recurrenceStart: null,
  projectId: null,
  parentId: null,
  tags: [],
  subtasks: [],
  position: 1,
  createdAt: "2027-01-01T00:00:00Z",
  version: 1,
  ...values,
});

const event = (title: string, start: string, end: string): EventView => ({
  id: title,
  title,
  notes: "",
  version: 1,
  occurrenceDate: null,
  changed: false,
  allDay: false,
  startsAt: at(start),
  endsAt: at(end),
  timezone: zone,
  startDate: null,
  endDate: null,
});

const block: BlockView = {
  id: "block",
  taskId: "Planned task",
  title: "Planned task",
  startsAt: at("14:00"),
  endsAt: at("15:00"),
  version: 1,
  completed: false,
  priority: "none",
  taskVersion: 1,
  parentId: null,
  recurrenceRule: null,
  projectId: null,
  projectName: null,
  projectColor: null,
};

const snapshot = (open: TaskView[], completed: TaskView[] = []): Snapshot => ({
  readAt: now,
  meta: { projects: [], tags: [], inboxOpen: 0, timeZone: zone },
  lists: { today: { open, completed, completedTotal: completed.length } },
});

const calendar = (events: EventView[] = [], blocks: BlockView[] = []): CalendarSnapshot => ({
  readAt: now,
  from: day,
  to: day,
  timeZone: zone,
  series: {},
  events,
  tasks: [],
  blocks,
});

const focus: FocusSnapshot = {
  state: {
    now: new Date(now).toISOString(),
    session: null,
    rounds: 0,
    suggested: "focus",
    lengths: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 },
    lastTask: null,
  },
  day: [],
  timeZone: zone,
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
  vi.useFakeTimers({ now, toFake: ["Date"] });
  loadSnapshot.mockResolvedValue({ status: "offline" });
  sendTask.mockReturnValue(new Promise(() => {}));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function show(tasks: Snapshot, entries: CalendarSnapshot) {
  renderWithMessages(
    <ChangesProvider>
      <PlanningProvider>
        <TasksProvider>
          <CalendarProvider>
            <FocusProvider>
              <TodayView tasks={tasks} calendar={entries} focus={focus} now={now} />
            </FocusProvider>
          </CalendarProvider>
        </TasksProvider>
      </PlanningProvider>
    </ChangesProvider>,
  );
  await act(async () => {});
}

const ribbon = () => screen.getByRole("list", { name: "Einträge des Tages" });
const openList = () => screen.getByRole("list", { name: "Offene Aufgaben für heute" });
const hours = () => document.querySelector("[data-ribbon] [aria-hidden]")!.children.length;

describe("TodayView", () => {
  it("says the date, the open tasks and the next event", async () => {
    await show(
      snapshot([task("One"), task("Two")]),
      calendar([event("Over", "09:00", "10:00"), event("Dinner", "19:00", "20:00")]),
    );

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Heute: Montag, 3. Mai",
    );
    expect(screen.getByText("Noch 2 Aufgaben und ein Termin um 19:00.")).toBeTruthy();
  });

  it("lists the entries of the ribbon by time, with full names", async () => {
    await show(
      snapshot([task("Planned task", { dueDate: null })]),
      calendar([event("Late", "16:00", "16:05"), event("Early", "09:00", "10:00")], [block]),
    );

    const names = within(ribbon())
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(names).toEqual([
      "Early 09:00 – 10:00",
      "Geplante Aufgabe: Planned task 14:00 – 15:00",
      "Late 16:00 – 16:05",
    ]);
    // 8 to 21.
    expect(hours()).toBe(13);
    expect(screen.getByText("Jetzt: 12:00")).toBeTruthy();
  });

  it("widens the hours for what is outside them", async () => {
    await show(
      snapshot([]),
      calendar([event("Dawn", "06:30", "07:00"), event("Night", "22:00", "23:30")]),
    );

    expect(hours()).toBe(18);
  });

  it("gives overlapping entries lanes of their own", async () => {
    await show(
      snapshot([]),
      calendar([event("A", "09:00", "10:00"), event("B", "09:30", "10:30")]),
    );

    const items = within(ribbon()).getAllByRole("listitem");
    expect(items.map((item) => item.style.top)).toEqual(["0%", "50%"]);
  });

  it("shows completed tasks struck through at the end, and an empty day", async () => {
    await show(snapshot([], [task("Done", { status: "completed" })]), calendar());

    const done = screen.getByRole("list", { name: "Heute erledigt" });
    expect(within(done).getByRole("button", { name: "Done" }).className).toContain(
      "line-through",
    );
    expect(within(done).queryByRole("button", { name: /auf morgen/ })).toBeNull();
    cleanup();

    await show(snapshot([]), calendar());
    expect(screen.getByRole("heading", { name: "Für heute steht nichts an" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fokus starten" })).toBeTruthy();
  });

  it("moves a task to tomorrow at once, with its block", async () => {
    await show(
      snapshot([task("Planned task"), task("Stays")]),
      calendar([], [block]),
    );

    fireEvent.click(screen.getByRole("button", { name: "„Planned task“ auf morgen verschieben" }));
    await act(async () => {});

    expect(within(openList()).queryByRole("button", { name: "Planned task" })).toBeNull();
    expect(within(openList()).getByRole("button", { name: "Stays" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Einträge des Tages" })!.children).toHaveLength(0);
    expect(sendTask.mock.calls[0]![0]).toEqual({
      type: "postpone",
      id: "Planned task",
      input: {
        to: "2027-05-04",
        expectedVersion: 1,
        blocks: [{ id: "block", version: 1 }],
      },
    });
  });
});
