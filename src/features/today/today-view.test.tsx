// @vitest-environment jsdom
// The Today view with the providers of the app and a mocked server.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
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
import type { ListedSessionView } from "@/lib/focus";
import messages from "@/messages/de.json";
import { renderWithMessages } from "@/test/render";

import { TodayView } from "./today-view";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));
// Mocked without imports of them, which only their own features may have.
const { sendTask, sendEvent, loadSnapshot, loadCalendar, sendUndo, sendFocus } = vi.hoisted(() => ({
  sendFocus: vi.fn(),
  sendTask: vi.fn(),
  sendEvent: vi.fn(),
  loadSnapshot: vi.fn(),
  loadCalendar: vi.fn(),
  sendUndo: vi.fn(),
}));
vi.mock("@/features/tasks/api", () => ({ loadSnapshot, sendChange: sendTask }));
vi.mock("@/features/calendar/api", () => ({
  loadCalendar,
  sendChange: sendEvent,
}));
vi.mock("@/features/planning/api", () => ({
  // Never answered.
  sendBlock: vi.fn(() => new Promise(() => {})),
  loadBlockTask: vi.fn(),
}));
vi.mock("@/features/focus/api", () => ({
  loadFocus: vi.fn(async () => ({ status: "offline" })),
  loadTotal: vi.fn(async () => ({ total: 0 })),
  sendFocus,
}));
vi.mock("@/components/changes/api", () => ({ sendUndo }));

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
  completed: false,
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
// The queue of requests outlives a test, and waits for each answer.
const unanswered: ((answer: unknown) => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ["Date"] });
  loadSnapshot.mockResolvedValue({ status: "offline" });
  sendTask.mockImplementation(() => new Promise((resolve) => unanswered.push(resolve)));
  loadCalendar.mockResolvedValue({ status: "offline" });
  // Never answered: what is shown is what was typed.
  sendEvent.mockImplementation(() => new Promise(() => {}));
});
afterEach(async () => {
  // Each answer lets the next request of the queue go.
  while (unanswered.length) {
    await act(async () => unanswered.shift()!({ outcome: { status: "not_found" } }));
  }
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  // Reading is tried again after a pause, which may end after the last test.
  loadSnapshot.mockResolvedValue({ status: "offline" });
  loadCalendar.mockResolvedValue({ status: "offline" });
});

function app(tasks: Snapshot, entries: CalendarSnapshot) {
  // As in the root layout: the dialog of a task is inside the providers of focus.
  return (
    <ChangesProvider>
      <FocusProvider>
        <PlanningProvider>
          <TasksProvider>
            <CalendarProvider>
              <TodayView tasks={tasks} calendar={entries} focus={focus} now={now} />
            </CalendarProvider>
          </TasksProvider>
        </PlanningProvider>
      </FocusProvider>
    </ChangesProvider>
  );
}

async function show(tasks: Snapshot, entries: CalendarSnapshot) {
  renderWithMessages(app(tasks, entries));
  await act(async () => {});
}

const plan = () => screen.getByRole("region", { name: "Tagesplan" });
const planList = () => within(plan()).getByRole("list", { name: "Termine" });
const agenda = () => within(screen.getByRole("region", { name: "Heute anstehend" }));
const openList = () => document.querySelector<HTMLElement>("[data-section=open]")!;
const doneList = () => document.querySelector<HTMLElement>("[data-section=completed]")!;
const hours = () => plan().querySelectorAll("[data-hour]").length;
const openTask = (name: string) => {
  fireEvent.click(agenda().getByRole("button", { name: new RegExp(`^${name}`) }));
  return within(screen.getByRole("dialog"));
};
/** Opens "More" of the dialog, which is closed at first. */
const openMore = () =>
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mehr" }));
/** The dialog of a task with what is under "More". */
const openAll = (name: string) => {
  const dialog = openTask(name);
  openMore();
  return dialog;
};
/** "Tomorrow" is in the dialog of a task, under "More". */
const postpone = (name: string) =>
  fireEvent.click(openAll(name).getByRole("button", { name: "Auf morgen" }));

describe("TodayView", () => {
  it("has the title and the date, and one list in the page", async () => {
    await show(snapshot([task("One"), task("Two")]), calendar([], []));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Heute");
    expect(screen.getByText("Montag, 3. Mai")).toBeTruthy();
    expect(document.querySelectorAll("[data-section=open]")).toHaveLength(1);
    expect(screen.getAllByRole("checkbox", { name: "Erledigt: One" })).toHaveLength(1);
    expect(screen.getAllByRole("textbox", { name: "Neue Aufgabe" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Neue Aufgabe" })).toBeNull();
  });

  it("says the project of a block, which its color shows", async () => {
    const inProject = { ...block, projectName: "Haushalt", projectColor: "#64748b" };
    await show(
      snapshot([task("Planned task", { dueDate: null })]),
      calendar([], [inProject]),
    );

    expect(within(planList()).getByRole("button").textContent).toMatch(/15:00, Haushalt$/);
  });

  it("shows events and blocks by time, with full names, and the present time", async () => {
    await show(
      snapshot([task("Planned task", { dueDate: null })]),
      calendar([event("Late", "16:00", "16:05"), event("Early", "09:00", "10:00")], [block]),
    );

    const names = within(planList())
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(names).toEqual([
      "Early 09:00 – 10:00",
      "Geplante Aufgabe: Planned task 14:00 – 15:00",
      "Late 16:00 – 16:05",
    ]);
  });

  it("has all hours, also for what is early or late", async () => {
    await show(
      snapshot([]),
      calendar([event("Dawn", "06:30", "07:00"), event("Night", "22:00", "23:30")]),
    );

    expect(hours()).toBe(24);
    expect(within(planList()).getAllByRole("button")).toHaveLength(2);
  });

  it("puts overlapping entries side by side", async () => {
    await show(
      snapshot([]),
      calendar([event("A", "09:00", "10:00"), event("B", "09:30", "10:30")]),
    );

    const items = within(planList()).getAllByRole("listitem");
    expect(items.map((item) => item.style.left)).toEqual(["0%", "50%"]);
  });

  it("has whole days above the axis, but no due task without a block", async () => {
    const trip: EventView = {
      ...event("Trip", "00:00", "01:00"),
      allDay: true,
      startsAt: null,
      endsAt: null,
      timezone: null,
      startDate: day,
      endDate: day,
    };
    const due = {
      id: "Due",
      title: "Due",
      priority: "none",
      version: 1,
      projectId: null,
      projectName: null,
      projectColor: null,
      dueDate: day,
      dueTime: null,
    } as CalendarSnapshot["tasks"][number];
    await show(snapshot([task("Due")]), { ...calendar([trip]), tasks: [due] });

    const above = within(plan()).getByRole("list", { name: "Ganztägig und fällig" });
    expect(within(above).getByRole("button", { name: "Trip" })).toBeTruthy();
    expect(within(plan()).queryByText("Due")).toBeNull();
    expect(agenda().getByRole("button", { name: "Due" })).toBeTruthy();
  });

  it("opens a time block from the schedule", async () => {
    await show(snapshot([task("Planned task")]), calendar([], [block]));

    fireEvent.click(within(planList()).getByRole("button", { name: /Planned task/ }));
    await act(async () => {});

    expect(screen.getByRole("dialog").textContent).toContain("Planned task");
  });

  it("shows completed tasks struck through at the end, and an empty day", async () => {
    await show(snapshot([], [task("Done", { status: "completed" })]), calendar());

    const done = doneList();
    expect(within(done).getByText("Done").className).toContain("line-through");
    expect(within(done).queryByRole("button", { name: /auf morgen/i })).toBeNull();
    cleanup();

    await show(snapshot([]), calendar());
    expect(screen.getByRole("heading", { name: "Für heute steht nichts an" })).toBeTruthy();
  });

  it("moves a task to tomorrow at once, with its block", async () => {
    await show(
      snapshot([task("Planned task"), task("Stays")]),
      calendar([], [block]),
    );

    postpone("Planned task");
    await act(async () => {});

    expect(within(openList()).queryByRole("button", { name: /^Planned task/ })).toBeNull();
    expect(within(openList()).getByRole("button", { name: "Stays" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Termine" })).toBeNull();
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

  const own = (id: string, values: Partial<TaskView> = {}) =>
    [task("Planned task", { id, ...values }), { ...block, taskId: id }] as const;
  const planned = () => within(openList()).queryByRole("button", { name: /^Planned task/ });

  it.each([["conflict"], ["offline"]])(
    "brings task and block back after %s",
    async (status) => {
      const [item, its] = own(status!);
      sendTask.mockResolvedValue({
        outcome: status === "conflict" ? { status, current: item } : { status },
      });
      await show(snapshot([item, task("Stays")]), calendar([], [its]));

      postpone("Planned task");
      await act(async () => {});

      expect(planned()).toBeTruthy();
      expect(within(planList()).getAllByRole("button")).toHaveLength(1);
    },
  );

  it("completes and reopens a task within the list of today", async () => {
    await show(snapshot([task("One"), task("Two")]), calendar());

    fireEvent.click(within(openList()).getByRole("checkbox", { name: /One/ }));
    await act(async () => {});
    expect(within(doneList()).getByRole("button", { name: "One", hidden: true })).toBeTruthy();
    expect(within(openList()).queryByRole("button", { name: "One" })).toBeNull();

    fireEvent.click(within(doneList()).getByRole("checkbox", { name: /One/, hidden: true }));
    await act(async () => {});
    expect(within(openList()).getByRole("button", { name: "One" })).toBeTruthy();
    expect(doneList()).toBeNull();
  });

  it("keeps the postponed block away until a newer calendar is read", async () => {
    const [item, its] = own("kept", { dueDate: null });
    sendTask.mockResolvedValue({
      outcome: { status: "ok", item, changed: true, changeId: "change", versions: [] },
    });
    loadCalendar.mockResolvedValue({ status: "offline" });
    await show(snapshot([item, task("Stays")]), calendar([], [its]));

    postpone("Planned task");
    await act(async () => {});

    // The answer is in, the calendar is still the old one.
    expect(screen.queryByRole("list", { name: "Termine" })).toBeNull();

    loadCalendar.mockResolvedValue({ ...calendar([], [its]), readAt: now + 1 });
    await act(async () => void window.dispatchEvent(new Event("online")));
    expect(planList()).toBeTruthy();
  });

  it("hides a planned task at once whose earlier block stays behind", async () => {
    const [item, its] = own("early", { dueDate: null });
    const early = { ...its, id: "early", startsAt: at("07:00"), endsAt: at("08:00") };
    const late = { ...its, startsAt: at("09:00"), endsAt: at("10:00") };
    await show(
      snapshot([item, task("Stays")]),
      calendar([], [early, late]),
    );

    postpone("Planned task");
    await act(async () => {});

    expect(planned()).toBeNull();
    expect(within(planList()).getAllByRole("button")).toHaveLength(1);
  });

  it.each([
    ["07:15", 7.25],
    ["12:00", 12],
    ["23:59", 23 + 59 / 60],
  ])("puts the marker of now at %s", async (time, hour) => {
    vi.setSystemTime(Date.parse(at(time)));
    await show(snapshot([]), calendar());

    const marker = plan().querySelector<HTMLElement>("[data-now]")!;
    expect(marker.style.top).toBe(`calc(${hour} * var(--hour))`);
  });

  it("has the axis also without entries, and no empty lists", async () => {
    await show(snapshot([], [task("Done", { status: "completed" })]), calendar());

    expect(screen.queryByRole("list", { name: "Termine" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Ganztägig und fällig" })).toBeNull();
    expect(openList().children).toHaveLength(0);
    expect(hours()).toBe(24);
    expect(within(plan()).getByRole("group", { name: /./ })).toBeTruthy();
    expect(within(plan()).getByText("Heute keine Termine und keine eingeplante Zeit.")).toBeTruthy();
  });

  it("shows the page also with a zone that the browser does not know", async () => {
    const unknown = "Mars/Olympus";
    const tasks = snapshot([task("Planned task", { dueTime: "15:00" })]);
    tasks.meta.timeZone = unknown;
    await show(tasks, {
      ...calendar([event("Dinner", "19:00", "20:00")], [block]),
      timeZone: unknown,
    });

    expect(within(planList()).getAllByRole("button")).toHaveLength(2);
    expect(screen.getByText(/Mars\/Olympus/)).toBeTruthy();
  });

  it("does not wait for a day of a zone that the browser does not know", async () => {
    vi.useFakeTimers({
      now,
      toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    // The server is still on the day before there.
    const other = { ...calendar(), from: "2027-05-02", to: "2027-05-02", timeZone: "Mars/Olympus" };
    await show(snapshot([]), other);
    await act(() => vi.advanceTimersByTimeAsync(180_000));

    expect(router.refresh).not.toHaveBeenCalled();
    expect(screen.getByText("Heute keine Termine und keine eingeplante Zeit.")).toBeTruthy();
  });

  it("asks again after midnight while the server is still on the old day", async () => {
    vi.useFakeTimers({
      now: Date.parse(at("23:59")),
      toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    const yesterday = task("Yesterday", { status: "completed", completedAt: at("10:00") });
    await show(snapshot([], [yesterday]), calendar());
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    // The minute changes, and so does the day. The refresh brings nothing new.
    await wait(60_000);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Heute keine Termine und keine eingeplante Zeit.")).toBeNull();
    expect(screen.getAllByText(/Wird geladen|Lädt/).length).toBeGreaterThan(0);
    expect(within(plan()).getByText(/Wird geladen|Lädt/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Yesterday" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Für heute steht nichts an" })).toBeNull();

    const loads = loadSnapshot.mock.calls.length;
    await wait(5_000);
    expect(router.refresh).toHaveBeenCalledTimes(2);
    expect(loadSnapshot.mock.calls.length).toBeGreaterThan(loads);
    await wait(15_000);
    expect(router.refresh).toHaveBeenCalledTimes(3);
    await wait(60_000);
    expect(router.refresh).toHaveBeenCalledTimes(4);

    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await wait(180_000);
    expect(router.refresh).toHaveBeenCalledTimes(4);
    hidden.mockRestore();
  });
});

describe("the list of TodayView", () => {
  const rows = () =>
    [...document.querySelectorAll("[data-section=open] > li")].map((item) =>
      item.querySelector("button:not([role])")!.textContent!.replace(/\s+/g, " "),
    );
  const done = () => document.querySelector<HTMLDetailsElement>("details");
  const session = {
    id: "session",
    taskId: "One",
    kind: "focus",
    status: "running",
    plannedSeconds: 1500,
    startedAt: new Date(now - 1_021_000).toISOString(),
    pausedAt: null,
    pausedMs: 0,
    endedAt: null,
    version: 1,
    title: "Write",
    projectColor: null,
    taskInTrash: false,
  } as ListedSessionView;

  async function showWith(values: Partial<ListedSessionView>) {
    const running = { ...focus, state: { ...focus.state, session: { ...session, ...values } } };
    renderWithMessages(
      <ChangesProvider>
        <FocusProvider>
          <PlanningProvider>
            <TasksProvider>
              <CalendarProvider>
                <TodayView tasks={snapshot([])} calendar={calendar()} focus={running} now={now} />
              </CalendarProvider>
            </TasksProvider>
          </PlanningProvider>
        </FocusProvider>
      </ChangesProvider>,
    );
    await act(async () => {});
  }

  it("has a plain header with the settings, and one list in order", async () => {
    const inProject = task("Report", { projectId: "p", dueTime: "16:00" });
    const tasks = snapshot([
      inProject,
      task("Meter", { dueDate: "2027-05-02" }),
      task("Old", { dueDate: "2027-04-20" }),
      task("Planned task"),
    ]);
    tasks.meta.projects = [
      { id: "p", name: "Haushalt", color: "#64748b", archived: false } as never,
    ];
    await show(
      tasks,
      calendar([event("Over", "09:00", "10:00"), event("Dinner", "19:00", "20:00")], [block]),
    );

    expect(screen.getByRole("link", { name: "Einstellungen" }).getAttribute("href")).toBe(
      "/settings",
    );
    expect(rows()).toEqual([
      "Old, Überfällig: 20. Apr.",
      "Meter, Überfällig: Gestern",
      "Planned task 14:00",
      "Report 16:00",
      "Dinner, Termin, 19:00",
    ]);
    expect(
      agenda().getByRole("checkbox", { name: "Erledigt: Report, Projekt: Haushalt" }),
    ).toBeTruthy();
    expect(agenda().queryByRole("button", { name: /auf morgen/ })).toBeNull();
  });

  it("ticks an event off in the list, at once and without opening it", async () => {
    const dinner = event("Dinner", "19:00", "20:00");
    const item = { ...dinner, completed: true };
    sendEvent.mockResolvedValueOnce({
      outcome: { status: "ok", item, changed: true, changeId: null, versions: [] },
    });
    await show(snapshot([]), calendar([dinner]));

    const box = agenda().getByRole("checkbox", { name: "Dinner erledigt" });
    expect(box.closest("button:not([role])")).toBeNull();
    fireEvent.click(box);
    await act(async () => {});

    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(sendEvent.mock.calls[0]![0]).toMatchObject({ type: "complete", id: "Dinner" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(rows()).toEqual(["Dinner, Termin, erledigt, 19:00"]);
  });

  it("lists a task at a time once, and shows it in the schedule", async () => {
    const due = {
      id: "Report",
      title: "Report",
      priority: "none" as const,
      version: 1,
      projectId: null,
      projectName: null,
      projectColor: null,
      dueDate: day,
      dueTime: "16:00:00",
      estimateMinutes: null,
      completed: false,
      repeats: false,
    };
    await show(snapshot([task("Report", { dueTime: "16:00" })]), {
      ...calendar([event("Dinner", "19:00", "20:00")]),
      tasks: [due],
    });

    expect(rows()).toEqual(["Report 16:00", "Dinner, Termin, 19:00"]);
    expect(within(planList()).getByRole("checkbox", { name: "Report erledigt" })).toBeTruthy();
    expect(planList().textContent).toContain("16:00 – 16:30");
  });

  it("opens an event", async () => {
    await show(snapshot([]), calendar([event("Dinner", "19:00", "20:00")]));

    fireEvent.click(agenda().getByRole("button", { name: /Dinner/ }));

    expect(within(screen.getByRole("dialog")).getByRole("heading").textContent).toBe(
      "Termin bearbeiten",
    );
  });

  it("folds done tasks away, and completes and reopens", async () => {
    await show(snapshot([task("One"), task("Two")]), calendar());
    expect(done()).toBeNull();

    const box = agenda().getByRole("checkbox", { name: "Erledigt: One" });
    box.focus();
    fireEvent.click(box);
    await act(async () => {});

    expect(done()!.open).toBe(false);
    expect(done()!.querySelector("summary")!.textContent).toBe("Erledigt (1)");
    expect(rows()).toEqual(["Two"]);
    // The focus stays in this list.
    expect(document.activeElement?.closest("section")?.getAttribute("aria-label")).toBe(
      "Heute anstehend",
    );
    fireEvent.click(within(done()!).getByRole("checkbox", { name: "Erledigt: One", hidden: true }));
    await act(async () => {});
    expect(rows()).toContain("One");
    expect(done()).toBeNull();
  });

  it("says the focus time, and has no focus line without a session", async () => {
    await show(snapshot([]), calendar());

    expect(screen.getByText("0 Minuten Fokus heute")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Zum Timer/ })).toBeNull();
    expect(agenda().getByRole("heading", { name: "Für heute steht nichts an" })).toBeTruthy();
  });

  it.each([
    [{}, "Zum Timer: Write 07:59"],
    [
      { status: "paused", pausedAt: new Date(now - 60_000).toISOString() },
      "Zum Timer: WritePausiert 08:59",
    ],
    [{ kind: "short_break", taskId: null, title: null }, "Zum Timer: Kurze Pause 07:59"],
  ] as const)("leads from the line of a session to the timer: %o", async (values, text) => {
    await showWith(values);

    const link = screen.getByRole("link", { name: /Zum Timer/ });
    expect(link.getAttribute("href")).toBe("/focus");
    expect(link.textContent).toBe(text);
  });

  const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Neue Aufgabe" });
  async function add(text: string) {
    fireEvent.change(field(), { target: { value: text } });
    await act(() => vi.dynamicImportSettled());
  }

  it.each([
    ["Blumen", "Mo., 3. Mai 2027", "2027-05-03"],
    ["Blumen morgen", "Di., 4. Mai 2027", "2027-05-04"],
  ])("adds %s as due on the day that the preview says", async (text, shown, date) => {
    await show(snapshot([]), calendar());
    expect(field().placeholder).toBe("Was steht an?");
    expect(screen.queryByRole("region", { name: "So wird gespeichert" })).toBeNull();

    await add(text);
    const preview = await screen.findByRole("region", { name: "So wird gespeichert" });
    expect(preview.textContent).toContain(shown);
    fireEvent.click(screen.getByRole("button", { name: "Anlegen" }));
    await act(async () => {});

    expect(sendTask.mock.calls[0]![0]).toMatchObject({
      type: "create",
      input: { title: "Blumen", dueDate: date },
    });
    expect(field().value).toBe("");
  });

  it("hands the date of today to the details", async () => {
    await show(snapshot([]), calendar());

    await add("Blumen");
    fireEvent.click(await screen.findByRole("button", { name: "Mehr Angaben" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector<HTMLInputElement>('[name="dueDate"]')!.value).toBe(day);
  });

  it("moves a task to tomorrow from its dialog, with undo", async () => {
    let answer: (reply: unknown) => void = () => {};
    sendTask.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    sendUndo.mockResolvedValue({ outcome: { status: "offline" } });
    await show(
      snapshot([task("Planned task"), task("Stays")]),
      calendar([], [block]),
    );

    const dialog = openAll("Planned task");
    fireEvent.click(dialog.getByRole("button", { name: "Auf morgen" }));
    await act(async () => {});

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendTask.mock.calls[0]![0]).toEqual({
      type: "postpone",
      id: "Planned task",
      input: { to: "2027-05-04", expectedVersion: 1, blocks: [{ id: "block", version: 1 }] },
    });
    expect(rows()).toEqual(["Stays"]);

    const item = task("Planned task", { dueDate: "2027-05-04", version: 2 });
    await act(async () =>
      answer({ outcome: { status: "ok", item, changed: true, changeId: "change", versions: [] } }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Rückgängig/ }));
    await act(async () => {});
    expect(sendUndo).toHaveBeenCalled();
  });

  it("asks about unsaved input, and moves nothing until that is decided", async () => {
    await show(snapshot([task("One")]), calendar());

    const dialog = openAll("One");
    fireEvent.change(dialog.getByLabelText("Titel"), { target: { value: "Changed" } });
    fireEvent.click(dialog.getByRole("button", { name: "Auf morgen" }));
    await act(async () => {});

    expect(screen.getByText("Deine Eingaben verwerfen?")).toBeTruthy();
    expect(dialog.getByLabelText<HTMLInputElement>("Titel").value).toBe("Changed");
    expect(sendTask).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole("button", { name: "Verwerfen" }));
    await act(async () => {});
    expect(sendTask).not.toHaveBeenCalled();
    fireEvent.click(openAll("One").getByRole("button", { name: "Auf morgen" }));
    await act(async () => {});
    expect(sendTask.mock.calls[0]![0]).toMatchObject({ type: "postpone", id: "One" });
  });

  it("starts a focus session from the dialog", async () => {
    // Never answered: the session is shown at once.
    sendFocus.mockImplementation(() => new Promise(() => {}));
    await show(snapshot([task("One")]), calendar());

    const dialog = openAll("One");
    fireEvent.click(dialog.getByRole("button", { name: "Fokus starten: One" }));
    await act(async () => {});

    expect(sendFocus.mock.calls[0]![0]).toMatchObject({ type: "start", input: { taskId: "One" } });
    expect(screen.getByRole("link", { name: /Zum Timer/ }).textContent).toContain("One");
    expect(dialog.getByRole("link", { name: /One/ }).getAttribute("href")).toBe("/focus");
  });

  const child = (title: string, values: Partial<TaskView> = {}) =>
    task(title, { parentId: "Parent", dueDate: null, ...values });

  it("lists subtasks of a listed task, which can be completed and moved", async () => {
    const parent = task("Parent", {
      subtasks: [
        child("Planned task"),
        child("Due", { dueDate: day }),
        child("Late", { dueDate: "2027-05-02" }),
      ],
    });
    await show(snapshot([parent]), calendar([], [block]));

    expect(rows()).toEqual([
      "Late Teil von „Parent“, Überfällig: Gestern",
      "Parent",
      "Due Teil von „Parent“",
      "Planned task Teil von „Parent“ 14:00",
    ]);
    fireEvent.click(agenda().getByRole("checkbox", { name: "Erledigt: Due" }));
    await act(async () => {});
    expect(rows()).toHaveLength(3);

    fireEvent.click(openAll("Planned task").getByRole("button", { name: "Auf morgen" }));
    await act(async () => {});
    expect(rows()).toHaveLength(2);
  });

  it("keeps a completed subtask among the done ones, reopens it and takes it back", async () => {
    const family = (status: "open" | "completed", readAt: number) => {
      const due = child("Due", { dueDate: day, status, completedAt: undefined });
      const parent = task("Parent", { subtasks: [due] });
      return { ...snapshot([parent, task("Next")]), readAt };
    };
    let reads = now;
    sendTask.mockImplementation(async ({ type }) => ({
      outcome: { status: "ok", changed: true, changeId: type, versions: [] },
      snapshot: family(type === "complete" ? "completed" : "open", ++reads),
    }));
    await show(family("open", now), calendar());
    const names = () => rows().map((name) => name.trim().split(" ")[0]);
    const focused = () => document.activeElement?.getAttribute("aria-label");

    const order = names();
    const neighbour = order[order.indexOf("Due") + 1] ?? order[order.indexOf("Due") - 1];
    const box = agenda().getByRole("checkbox", { name: "Erledigt: Due" });
    box.focus();
    fireEvent.click(box);
    await act(async () => {});

    expect(focused()).toBe(`Erledigt: ${neighbour}`);
    expect(names()).not.toContain("Due");
    expect(done()!.querySelector("summary")!.textContent).toBe("Erledigt (1)");
    expect(done()!.textContent).toContain("Teil von „Parent“");

    sendUndo.mockResolvedValue({
      outcome: { status: "ok", changeId: "undo", versions: [] },
      parts: { tasks: family("open", now + 10) },
    });
    fireEvent.click(screen.getByRole("button", { name: /Rückgängig/ }));
    await act(async () => {});
    expect(names()).toContain("Due");
    expect(done()).toBeNull();

    reads = now + 20;
    fireEvent.click(agenda().getByRole("checkbox", { name: "Erledigt: Due" }));
    await act(async () => {});
    fireEvent.click(within(done()!).getByRole("checkbox", { name: "Erledigt: Due", hidden: true }));
    await act(async () => {});
    expect(names()).toContain("Due");
    expect(done()).toBeNull();
    expect(sendTask.mock.lastCall![0]).toMatchObject({ type: "reopen", id: "Due" });
  });

  it("reads the tasks and the day again every minute", async () => {
    vi.useFakeTimers({ now });
    loadSnapshot.mockResolvedValue({ status: "signed_out" });
    loadCalendar.mockResolvedValue({ status: "signed_out" });
    await show(snapshot([task("One")]), calendar());
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    loadSnapshot.mockClear();
    loadCalendar.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    // Not a count: loops of earlier tests try again in real time.
    expect(loadSnapshot).toHaveBeenCalled();
    expect(loadCalendar).toHaveBeenCalled();
  });

  it("takes the button for tomorrow away once the task has left the day", async () => {
    await show(snapshot([task("One")]), calendar());
    const dialog = openAll("One");
    expect(dialog.getByRole("button", { name: "Auf morgen" })).toBeTruthy();

    const moved = snapshot([task("One", { dueDate: "2027-05-10", version: 2 })]);
    loadSnapshot.mockResolvedValue({ ...moved, readAt: now + 1 });
    await act(async () => void window.dispatchEvent(new Event("focus")));

    expect(dialog.queryByRole("button", { name: "Auf morgen" })).toBeNull();
  });

  it("keeps the dialog open if nothing is left to move at the press", async () => {
    const planned = task("Planned task", { dueDate: null });
    await show(snapshot([planned]), calendar([], [block]));
    const dialog = openAll("Planned task");
    const button = dialog.getByRole("button", { name: "Auf morgen" });

    // The next day, on which the block is over and the task not of today.
    vi.setSystemTime(now + 86_400_000);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    fireEvent.click(button);
    await act(async () => {});

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Auf morgen" })).toBeNull();
    expect(sendTask).not.toHaveBeenCalled();
  });

  it("keeps what was typed before the page was ready", async () => {
    const page = (
      <NextIntlClientProvider locale="de" messages={messages} timeZone={zone}>
        {app(snapshot([]), calendar())}
      </NextIntlClientProvider>
    );
    const container = document.body.appendChild(document.createElement("div"));
    container.innerHTML = renderToString(page);
    const input = () => container.querySelector<HTMLInputElement>("[data-quick-inline]")!;
    input().value = "Milch";

    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => void (root = hydrateRoot(container, page)));
    await act(() => vi.dynamicImportSettled());

    expect(input().value).toBe("Milch");
    expect(screen.getByRole("button", { name: "Mehr Angaben" })).toBeTruthy();
    await act(async () => root.unmount());
    container.remove();
  });

  it("does not open an event that is still being saved", async () => {
    const saving = { ...event("Dinner", "19:00", "20:00"), pending: true };
    await show(snapshot([]), calendar([saving]));

    const button = agenda().getByRole("button", { name: /Dinner/ });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says that nothing is open when only done tasks are left", async () => {
    await show(snapshot([], [task("Done", { status: "completed" })]), calendar());

    expect(agenda().getByText("Alles erledigt.")).toBeTruthy();
  });

  it("is due on the day of sending, after midnight", async () => {
    vi.setSystemTime(Date.parse(at("23:59")));
    await show(snapshot([]), calendar());
    await add("Blumen");
    const preview = await screen.findByRole("region", { name: "So wird gespeichert" });
    expect(preview.textContent).toContain("3. Mai 2027");

    vi.setSystemTime(Date.parse(at("23:59")) + 120_000);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(preview.textContent).toContain("4. Mai 2027");
    vi.setSystemTime(Date.parse(at("23:59")) + 86_520_000);
    // Sent before the preview has caught up.
    fireEvent.click(screen.getByRole("button", { name: "Anlegen" }));
    await act(async () => {});

    expect(sendTask.mock.calls[0]![0]).toMatchObject({ input: { dueDate: "2027-05-05" } });
  });

  /** As a field that is, or is not, seen at this width. */
  const seen = (visible: () => boolean) => {
    Element.prototype.checkVisibility = visible;
    return () => delete (Element.prototype as Partial<Element>).checkVisibility;
  };

  it("offers the list in a message if the field is gone when the answer comes", async () => {
    let visible = true;
    const restore = seen(() => visible);
    let answer: (reply: unknown) => void = () => {};
    sendTask.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await show(snapshot([]), calendar());
    await add("Blumen");
    await screen.findByRole("region", { name: "So wird gespeichert" });
    fireEvent.click(screen.getByRole("button", { name: "Anlegen" }));
    await act(async () => {});

    visible = false;
    const item = task("Blumen");
    await act(async () =>
      answer({ outcome: { status: "ok", item, changed: true, changeId: "c", versions: [] } }),
    );

    expect(screen.getByRole("link", { name: "Liste ansehen" })).toBeTruthy();
    // Nor does the field still say that it is being saved.
    expect(screen.queryByText(/wird gespeichert …/)).toBeNull();
    restore();
  });

  it("loads nothing for a hidden field until it gets the focus", async () => {
    const restore = seen(() => false);
    await show(snapshot([]), calendar());
    const forField = () => loadSnapshot.mock.calls.filter(([lists]) => lists.length === 0);

    expect(forField()).toHaveLength(0);
    fireEvent.focus(field());
    expect(forField()).toHaveLength(1);
    restore();
  });

  it("offers tomorrow in the dialog, but not for a done task", async () => {
    await show(snapshot([task("One")], [task("Done", { status: "completed" })]), calendar());

    fireEvent.click(within(openList()).getByRole("button", { name: "One" }));
    openMore();
    expect(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Auf morgen" }),
    ).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Schließen" }));
    await act(async () => {});

    fireEvent.click(within(done()!).getByRole("button", { name: "Done", hidden: true }));
    openMore();
    expect(
      within(screen.getByRole("dialog")).queryByRole("button", { name: "Auf morgen" }),
    ).toBeNull();
  });
});

// Last, as its blocks and events are never answered, which holds up the queue.
describe("new entries in the schedule", () => {
  const scroller = () => plan().querySelector<HTMLElement>("[data-scrolls]")!;
  /** The axis at 100 px an hour, scrolled 100 px down. */
  function axis() {
    const element = plan().querySelector<HTMLElement>("[data-axis]")!;
    element.getBoundingClientRect = () => ({ top: -100, height: 2400 }) as DOMRect;
    return element;
  }
  /** Where 10:45 is on it. */
  const y = -100 + 10.75 * 100;
  function pointer(target: Element, type: string, clientY = y, pointerType = "mouse") {
    const init = { bubbles: true, clientY, button: 0 };
    const event = new MouseEvent(type, init);
    Object.defineProperty(event, "pointerType", { value: pointerType });
    fireEvent(target, event);
  }
  function click(target: Element, from = y) {
    pointer(target, "pointerdown", from);
    pointer(target, "click");
  }
  const dialog = () => screen.getByRole("dialog");
  const value = (name: string) =>
    dialog().querySelector<HTMLInputElement>(`[name="${name}"]`)?.value;
  const times = () => ["startDate", "startTime", "endTime"].map(value);
  const save = async (title: string) => {
    fireEvent.change(within(dialog()).getByLabelText("Titel"), { target: { value: title } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Speichern" }));
    await act(async () => {});
  };
  const early = event("Early", "09:00", "10:00");

  it("start at the half hour of a click on a free place, also between entries", async () => {
    await show(snapshot([]), calendar([early]));

    // The list of the entries lies over the axis.
    axis();
    click(planList());

    expect(times()).toEqual([day, "10:30", "11:30"]);
  });

  it("appear in the schedule when saved as an event, with the focus on it", async () => {
    sendEvent.mockImplementation(async ({ input }) => {
      const item = { ...event(input.id, "10:30", "11:30"), title: input.title };
      const outcome = { status: "ok", item, changed: true, changeId: "c", versions: [] };
      return { outcome, snapshot: { ...calendar([item]), readAt: now + 1 } };
    });
    await show(snapshot([]), calendar());

    click(axis());
    // Only an entry of several days is an event.
    fireEvent.change(within(dialog()).getByLabelText("Letzter Tag"), {
      target: { value: "2027-05-04" },
    });
    await save("Lunch");

    expect(screen.queryByRole("dialog")).toBeNull();
    const made = within(planList()).getByRole("button", { name: "Lunch 10:30 – 11:30" });
    expect(document.activeElement).toBe(made);
  });

  it("appear in the schedule when saved as a task", async () => {
    await show(snapshot([]), calendar());

    click(axis());
    await save("Report");

    expect(
      within(planList()).getByRole("button", { name: /Report 10:30 – 11:30/ }),
    ).toBeTruthy();
  });

  it("are not made by a click on an entry, which opens instead", async () => {
    await show(snapshot([]), calendar([early]));

    axis();
    click(within(planList()).getByRole("button", { name: /Early/ }));

    expect(within(dialog()).getByRole("heading").textContent).toBe("Termin bearbeiten");
    expect(value("startTime")).toBe("09:00");
  });

  it("have the time that was dragged over in the schedule", async () => {
    await show(snapshot([]), calendar());
    const element = axis();
    const mouse = { pointerId: 1, pointerType: "mouse" };
    const at = (hours: number) => -100 + hours * 100;

    fireEvent.pointerDown(element, { ...mouse, button: 0, clientY: at(12) });
    act(() => void fireEvent.pointerMove(window, { ...mouse, buttons: 1, clientY: at(14) }));
    act(() => void fireEvent.pointerUp(window, { ...mouse, clientY: at(14) }));

    expect(times()).toEqual([day, "12:00", "14:00"]);
  });

  it("have no row above the schedule that entries are dropped on", async () => {
    await show(snapshot([]), calendar());
    expect(plan().querySelector("[data-drop-day]")).toBeNull();
  });

  it("are not made by dragging or scrolling the schedule", async () => {
    await show(snapshot([]), calendar());

    click(axis(), y + 20);
    pointer(axis(), "pointerdown");
    scroller().scrollTop += 40;
    pointer(axis(), "click");

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("start at the next full hour with the button", async () => {
    await show(snapshot([]), calendar());

    fireEvent.click(screen.getByRole("button", { name: "Neuer Eintrag" }));

    expect(times()).toEqual([day, "13:00", "14:00"]);
  });

  it("show the half hour under the mouse, but not over an entry or for a finger", async () => {
    await show(snapshot([]), calendar([early]));
    const hint = () => document.querySelector<HTMLElement>("[data-hint]");

    pointer(axis(), "pointermove");
    expect(hint()!.style.top).toBe("calc(10.5 * var(--hour))");
    pointer(within(planList()).getByRole("button", { name: /Early/ }), "pointermove");
    expect(hint()).toBeNull();
    pointer(axis(), "pointermove", y, "touch");
    expect(hint()).toBeNull();
  });
});

describe("the schedule as in the calendar", () => {
  const mouse = { pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: 50 };
  const entry = (name: string) => within(planList()).getByRole("button", { name: new RegExp(name) });
  /** The axis at 1 px a minute, as jsdom has no layout. */
  beforeEach(() => {
    window.innerHeight = 5000;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const axis = (this as HTMLElement).dataset.day;
      return new DOMRect(0, 0, axis ? 100 : 2000, axis ? 1440 : 3000);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  async function drag(name: string, from: number, to: number) {
    fireEvent.pointerDown(entry(name), { ...mouse, button: 0, clientY: from * 60 });
    act(() => void fireEvent.pointerMove(window, { ...mouse, buttons: 1, clientY: to * 60 }));
    await act(async () => void fireEvent.pointerUp(window, { ...mouse, clientY: to * 60 }));
  }

  it("moves a block by dragging it", async () => {
    await show(snapshot([task("Planned task", { dueDate: null })]), calendar([], [block]));
    expect(entry("Planned task").textContent).toContain("14:00 – 15:00");

    await drag("Planned task", 14.5, 16.5);

    // At once. The queue may still wait for an answer of an earlier test.
    expect(entry("Planned task").textContent).toContain("16:00 – 17:00");
  });

  it("asks about a series after dragging one of it, outside of what phones hide", async () => {
    const date = at("09:00");
    const one: EventView = { ...event("Course", "09:00", "10:00"), occurrenceDate: date };
    await show(snapshot([]), {
      ...calendar([one]),
      series: { Course: { ...one, occurrenceDate: null, recurrenceRule: "FREQ=WEEKLY" } as never },
    });

    await drag("Course", 9.5, 11.5);

    const question = screen.getByRole("dialog");
    expect(within(question).getByRole("button", { name: "Ganze Serie" })).toBeTruthy();
    expect(plan().contains(question)).toBe(false);
    expect(sendEvent).not.toHaveBeenCalled();
  });

  it("zooms by key, but not from a field or where the schedule is hidden", async () => {
    await show(snapshot([]), calendar());
    const zoom = () => Number(plan().querySelector<HTMLElement>("[data-zoom]")!.dataset.zoom);
    const before = zoom();

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Neue Aufgabe" }), { key: "+" });
    expect(zoom()).toBe(before);

    const visible = vi.fn(() => false);
    Element.prototype.checkVisibility = visible;
    fireEvent.keyDown(document.body, { key: "+" });
    expect(zoom()).toBe(before);

    visible.mockReturnValue(true);
    fireEvent.keyDown(document.body, { key: "+" });
    expect(zoom()).toBe(before + 1);
    fireEvent.keyDown(document.body, { key: "-" });
    expect(zoom()).toBe(before);
    Reflect.deleteProperty(Element.prototype, "checkVisibility");
  });

  it("lets the wheel go on to the page at its end", async () => {
    await show(snapshot([]), calendar());
    const grid = plan().querySelector<HTMLElement>("[data-scrolls]")!;
    // Nothing to scroll in jsdom, so it is always at its end. True if it was not stopped.
    expect(fireEvent.wheel(grid, { deltaY: 100 })).toBe(true);
  });
});
