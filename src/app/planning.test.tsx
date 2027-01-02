// @vitest-environment jsdom
// Planning from the calendar, the task dialog and a task row, to the answer.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { sendUndo } from "@/components/changes/api";
import { ChangesProvider } from "@/components/changes/changes-provider";
import { DOUBLE_CLICK } from "@/components/ui/double-click";
import { loadCalendar } from "@/features/calendar/api";
import { CalendarProvider } from "@/features/calendar/calendar-provider";
import { CalendarView } from "@/features/calendar/calendar-view";
import type { CalendarSnapshot } from "@/features/calendar/types";
import { loadBlockTask, sendBlock, type Answer } from "@/features/planning/api";
import { PlanningProvider } from "@/features/planning/planning-provider";
import type { BlockRequest, BlockView } from "@/features/planning/types";
import { loadSnapshot, sendChange } from "@/features/tasks/api";
import { TaskList } from "@/features/tasks/task-list";
import { TasksProvider, useTaskState } from "@/features/tasks/tasks-provider";
import type { Snapshot, TaskView } from "@/features/tasks/types";
import { renderWithMessages } from "@/test/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/calendar",
}));
vi.mock("@/features/calendar/api", () => ({ loadCalendar: vi.fn(), sendChange: vi.fn() }));
vi.mock("@/features/planning/api", () => ({ sendBlock: vi.fn(), loadBlockTask: vi.fn() }));
vi.mock("@/features/tasks/api", () => ({ loadSnapshot: vi.fn(), sendChange: vi.fn() }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

// Thursday, 31 December 2026, 14:00 in Berlin.
const now = Date.parse("2026-12-31T13:00:00Z");

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ["Date"] });
  vi.mocked(loadCalendar).mockResolvedValue({ status: "signed_out" });
  vi.mocked(loadSnapshot).mockResolvedValue({ status: "signed_out" });
});
afterEach(async () => {
  // All tests share one queue, so no request may stay open.
  release.splice(0).forEach((end) => end({ outcome: { status: "offline" } }));
  await answered();
  cleanup();
  vi.useRealTimers();
  await answered();
  vi.resetAllMocks();
});

const release: ((answer: unknown) => void)[] = [];
const held = () =>
  new Promise<never>((resolve) => release.push(resolve as (answer: unknown) => void));

const answered = () => act(() => new Promise((resolve) => setTimeout(resolve)));
/** Lets the time pass in which the X of a dialog still asks. */
const settle = () => vi.setSystemTime(Date.now() + DOUBLE_CLICK + 1);

const free = {
  id: "task-1",
  title: "Ablage",
  priority: "none" as const,
  version: 3,
  dueDate: null,
  dueTime: null,
  estimateMinutes: 45,
  projectId: null,
  projectName: null,
  projectColor: null,
};

const block: BlockView = {
  id: "block-1",
  taskId: "task-2",
  title: "Bericht",
  // 10:00 to 11:00.
  startsAt: "2026-12-31T09:00:00.000Z",
  endsAt: "2026-12-31T10:00:00.000Z",
  version: 1,
  completed: false,
  priority: "none",
  taskVersion: 2,
  parentId: null,
  recurrenceRule: null,
  projectId: null,
  projectName: null,
  projectColor: null,
};

const calendar = (more: Partial<CalendarSnapshot> = {}): CalendarSnapshot => ({
  readAt: now,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events: [],
  tasks: [],
  blocks: [block],
  unplanned: { tasks: [free], total: 1 },
  ...more,
});

const task: TaskView = {
  id: "task-1",
  title: "Ablage",
  notes: "",
  priority: "none",
  status: "open",
  dueDate: null,
  dueTime: null,
  recurrenceRule: null,
  recurrenceStart: null,
  projectId: null,
  parentId: null,
  tags: [],
  subtasks: [],
  position: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  version: 3,
  estimateMinutes: 45,
};

const list = (open: TaskView[] = [task]): Snapshot => ({
  readAt: now,
  lists: { inbox: { open, completed: [], completedTotal: 0 } },
  meta: { projects: [], tags: [], inboxOpen: open.length, timeZone: "Europe/Berlin" },
});

function Inbox({ snapshot }: { snapshot: Snapshot }) {
  const state = useTaskState(snapshot, "inbox");
  return <TaskList list="inbox" state={state} timeZone="Europe/Berlin" now={now} />;
}

function show(children: React.ReactNode) {
  return renderWithMessages(
    <ChangesProvider>
      <PlanningProvider>
        <TasksProvider>
          <CalendarProvider>{children}</CalendarProvider>
        </TasksProvider>
      </PlanningProvider>
    </ChangesProvider>,
  );
}
const showCalendar = (data = calendar()) => {
  const view = show(
    <CalendarView
      snapshot={data}
      address={{ view: "week", date: "2026-12-31" }}
      followsToday={false}
      now={now}
    />,
  );
  // The tasks that are not planned are in a list, which is closed at first.
  fireEvent.click(screen.getByRole("button", { name: /Liste ein- oder ausblenden/ }));
  return view;
};

const dialog = () => screen.getByRole("dialog");
const button = (name: string) => within(dialog()).getByRole("button", { name });
const value = (label: string) => (within(dialog()).getByLabelText(label) as HTMLInputElement).value;
const type = (label: string, text: string) =>
  fireEvent.change(within(dialog()).getByLabelText(label), { target: { value: text } });
const click = async (element: HTMLElement) => {
  fireEvent.click(element);
  await answered();
};
const sent = () => vi.mocked(sendBlock).mock.calls.map(([request]) => request as BlockRequest);

const ok = (changed = true): Answer => ({
  outcome: {
    status: "ok",
    item: { id: "block-1", taskId: "task-2", startsAt: block.startsAt, endsAt: block.endsAt, version: 2 },
    changed,
    changeId: changed ? "change-1" : null,
    versions: [],
  },
});

const unplannedButton = () => screen.getByRole("button", { name: "Ablage einplanen" });
const blockButton = () => screen.getByRole("button", { name: /Geplante Aufgabe:\s*Bericht/ });

const planned = {
  blockId: "block-9",
  startsAt: "2026-12-31T14:00:00.000Z",
  endsAt: "2026-12-31T14:30:00.000Z",
  version: 1,
  more: 0,
};
const reportTask: TaskView = { ...task, id: "task-2", title: "Bericht", version: 2 };
const reportReply = {
  task: { ...reportTask, planned },
  snapshot: list([
    { ...reportTask, planned, subtasks: [{ ...task, id: "sub-1", title: "Gliederung", parentId: "task-2" }] },
  ]),
};

describe("planning from the calendar", () => {
  it("starts with the estimate and the next half hour, and sends once on a double click", async () => {
    vi.mocked(sendBlock).mockImplementation(held);
    showCalendar();
    await click(unplannedButton());

    expect(value("Tag")).toBe("2026-12-31");
    expect(value("Beginn")).toBe("14:30");
    expect(value("Dauer in Minuten")).toBe("45");
    expect(within(dialog()).getByText("Endet um 15:15")).toBeTruthy();
    await click(button("90 Min."));
    expect(button("90 Min.").getAttribute("aria-pressed")).toBe("true");
    expect(within(dialog()).getByText("Endet um 16:00")).toBeTruthy();

    fireEvent.click(button("Einplanen"));
    fireEvent.click(button("Einplanen"));
    await answered();
    expect(sent()).toEqual([
      {
        type: "create",
        input: {
          id: expect.any(String),
          taskId: "task-1",
          start: "2026-12-31T14:30",
          minutes: 90,
          timeZone: "Europe/Berlin",
        },
      },
    ]);
    // Shown at once, and not as open for planning any more.
    expect(screen.queryByRole("button", { name: "Ablage einplanen" })).toBeNull();
    expect(screen.getByText("Alles eingeplant.")).toBeTruthy();
  });

  it("shows errors at the fields and asks before it discards input", async () => {
    showCalendar();
    await click(unplannedButton());
    type("Dauer in Minuten", "0");
    await click(button("Einplanen"));
    expect(screen.getByText("Bitte gib 1 bis 1440 Minuten an.")).toBeTruthy();
    expect(sendBlock).not.toHaveBeenCalled();

    await click(button("Abbrechen"));
    expect(button("Weiter bearbeiten")).toBeTruthy();
    await click(button("Verwerfen"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes with the X at once, without saving, and Escape still asks", async () => {
    showCalendar();
    await click(unplannedButton());
    type("Dauer in Minuten", "20");
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await answered();
    expect(button("Weiter bearbeiten")).toBeTruthy();
    const back = vi.spyOn(window.history, "back");
    settle();
    await click(button("Schließen"));
    expect(screen.queryByRole("dialog")).toBeNull();
    // The entry in the history goes with the dialog.
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
    expect(sendBlock).not.toHaveBeenCalled();
    await click(unplannedButton());
    expect(value("Dauer in Minuten")).toBe("45");
  });

  it("brings the form back if a save fails that the X did not wait for", async () => {
    let fail!: (answer: Answer) => void;
    vi.mocked(sendBlock).mockReturnValueOnce(new Promise((resolve) => (fail = resolve)));
    showCalendar();
    await click(unplannedButton());
    type("Dauer in Minuten", "20");
    await click(button("Einplanen"));
    settle();
    await click(button("Schließen"));
    expect(screen.queryByRole("dialog")).toBeNull();

    fail({ outcome: { status: "server_error" } });
    await answered();
    expect(value("Dauer in Minuten")).toBe("20");
    expect(within(dialog()).getByRole("alert").textContent).toContain("„Ablage“");
  });

  it("keeps the input after a lost answer, and finds the block that was saved", async () => {
    vi.mocked(sendBlock).mockResolvedValueOnce({ outcome: { status: "offline" } });
    showCalendar();
    await click(unplannedButton());
    await click(button("Einplanen"));
    expect(dialog().textContent).toContain("Keine Verbindung. Der Zeitblock für „Ablage“");

    vi.mocked(sendBlock).mockResolvedValueOnce({
      outcome: {
        status: "ok",
        item: {
          id: "new",
          taskId: "task-1",
          startsAt: "2026-12-31T13:30:00.000Z",
          endsAt: "2026-12-31T14:15:00.000Z",
          version: 1,
        },
        changed: false,
        changeId: null,
        versions: [],
      },
    });
    await click(button("Einplanen"));
    // The same ID, so that there is no second block.
    const [first, second] = sent() as Extract<BlockRequest, { type: "create" }>[];
    expect(second!.input.id).toBe(first!.input.id);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("removes a block without a question and offers to undo it", async () => {
    vi.mocked(sendBlock).mockResolvedValue(ok());
    vi.mocked(sendUndo).mockImplementation(held);
    showCalendar();
    await click(blockButton());
    await click(button("Aus dem Kalender entfernen"));

    expect(sent()).toEqual([{ type: "remove", id: "block-1", input: { expectedVersion: 1 } }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    await click(screen.getByRole("button", { name: "Rückgängig" }));
    expect(vi.mocked(sendUndo).mock.calls[0]![0]).toMatchObject({ changeId: "change-1" });
  });

  it("sends only what was moved, and asks after a change elsewhere", async () => {
    vi.mocked(sendBlock).mockResolvedValueOnce({
      outcome: {
        status: "conflict",
        current: {
          id: "block-1",
          taskId: "task-2",
          startsAt: "2026-12-31T11:00:00.000Z",
          endsAt: "2026-12-31T12:00:00.000Z",
          version: 4,
        },
      },
    });
    vi.mocked(sendBlock).mockResolvedValueOnce(ok());
    showCalendar();
    await click(blockButton());
    type("Dauer in Minuten", "15");
    await click(button("Speichern"));

    expect(dialog().textContent).toContain("Dieser Zeitblock wurde an anderer Stelle geändert");
    // What was not typed is as it is there now.
    expect(value("Beginn")).toBe("12:00");
    expect(value("Dauer in Minuten")).toBe("15");
    await click(button("Trotzdem speichern"));
    expect(sent().map((request) => request.type === "update" && request.input)).toEqual([
      { minutes: 15, expectedVersion: 1 },
      { minutes: 15, expectedVersion: 4 },
    ]);
  });

  it("offers to plan a removed block again", async () => {
    vi.mocked(sendBlock).mockResolvedValueOnce({ outcome: { status: "not_found" } });
    showCalendar();
    await click(blockButton());
    type("Beginn", "16:00");
    await click(button("Speichern"));
    expect(dialog().textContent).toContain("an anderer Stelle entfernt");
    expect(button("Neu einplanen")).toBeTruthy();
  });

  it("opens the task of a block", async () => {
    vi.mocked(loadBlockTask).mockResolvedValue(reportReply);
    showCalendar();
    await click(blockButton());
    await click(button("Aufgabe öffnen"));
    expect(loadBlockTask).toHaveBeenCalledWith("task-2");
    expect(value("Titel")).toBe("Bericht");
    // Its list came along, so the dialog has all of it.
    expect(dialog().textContent).toContain("Gliederung");
    expect(dialog().textContent).toContain("Geplant: heute, 15:00 – 15:30");
    await click(button("Mehr"));
    expect(button("Einplanen")).toBeTruthy();
  });

  it("opens the task once, and keeps what was typed while it was loading", async () => {
    vi.mocked(loadBlockTask).mockImplementation(held);
    showCalendar();
    await click(blockButton());
    fireEvent.click(button("Aufgabe öffnen"));
    fireEvent.click(button("Aufgabe öffnen"));
    expect(loadBlockTask).toHaveBeenCalledTimes(1);

    type("Dauer in Minuten", "20");
    release.shift()!({ status: "offline" });
    await answered();
    expect(value("Dauer in Minuten")).toBe("20");
    expect(dialog().textContent).toContain("Keine Verbindung");

    await click(button("Aufgabe öffnen"));
    type("Dauer in Minuten", "25");
    release.shift()!(reportReply);
    await answered();
    expect(value("Titel")).toBe("Bericht");
    // The form waits behind the task.
    await click(button("Schließen"));
    expect(value("Dauer in Minuten")).toBe("25");
  });

  it("does not bring a closed form or its task back", async () => {
    vi.mocked(loadBlockTask).mockImplementation(held);
    showCalendar();
    await click(blockButton());
    await click(button("Aufgabe öffnen"));
    await click(button("Schließen"));
    release.shift()!(reportReply);
    await answered();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("puts the focus on the block, else on the next task that is not planned", async () => {
    const second = { ...free, id: "task-3", title: "Post" };
    const unplanned = { tasks: [free, second], total: 2 };
    vi.mocked(sendBlock).mockResolvedValue(ok());
    showCalendar(calendar({ unplanned }));
    await click(blockButton());
    type("Dauer in Minuten", "30");
    await click(button("Speichern"));
    expect(document.activeElement?.getAttribute("data-event-id")).toBe("block-1");

    // Planned for another week, which is not on screen.
    unplannedButton().focus();
    await click(unplannedButton());
    type("Tag", "2027-02-01");
    await click(button("Einplanen"));
    expect(document.activeElement?.getAttribute("data-unplanned")).toBe("task-3");
  });

  it("does not show a trashed task's block again before the calendar is read", async () => {
    vi.mocked(loadBlockTask).mockResolvedValue(reportReply);
    vi.mocked(sendChange).mockResolvedValue({
      outcome: { status: "ok", item: reportTask, changed: true, changeId: "change-2", versions: [] },
    } as never);
    showCalendar();
    await click(blockButton());
    await click(button("Aufgabe öffnen"));
    await click(button("In den Papierkorb"));
    expect(screen.queryByRole("button", { name: /Geplante Aufgabe:\s*Bericht/ })).toBeNull();
  });

  it("names the day on which a block over midnight ends", async () => {
    showCalendar();
    await click(unplannedButton());
    type("Beginn", "23:30");
    expect(within(dialog()).getByText("Endet am 01.01.2027 um 00:15")).toBeTruthy();
  });

  it("completes the task from the block", async () => {
    vi.mocked(sendChange).mockImplementation(held);
    showCalendar();
    await click(screen.getByRole("checkbox", { name: "Bericht erledigt" }));
    expect(vi.mocked(sendChange).mock.calls[0]![0]).toEqual({
      type: "complete",
      id: "task-2",
      input: { expectedVersion: 2 },
    });
    expect(screen.getByRole("checkbox", { name: "Bericht erledigt" }).getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("shows eight tasks that are not planned until all are asked for", async () => {
    const tasks = Array.from({ length: 10 }, (_, index) => ({ ...free, id: `t${index}`, title: `T${index}` }));
    showCalendar(calendar({ unplanned: { tasks, total: 12 } }));
    const section = screen.getByRole("region", { name: "Noch nicht eingeplant" });
    expect(within(section).getAllByRole("listitem")).toHaveLength(8);
    await click(within(section).getByRole("button", { name: "Alle anzeigen (10)" }));
    expect(within(section).getAllByRole("listitem")).toHaveLength(10);
    expect(section.textContent).toContain("2 weitere Aufgaben");
  });
});

describe("planning from the tasks", () => {
  it("comes in front of the task dialog, which keeps its input", async () => {
    vi.mocked(sendBlock).mockResolvedValue(ok());
    show(<Inbox snapshot={list()} />);
    await click(screen.getByRole("button", { name: "Ablage" }));
    type("Titel", "Ablage sortieren");
    await click(button("Mehr"));
    await click(button("Einplanen"));

    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(dialog().textContent).toContain("Aufgabe einplanen");
    expect(value("Dauer in Minuten")).toBe("45");
    await click(button("Einplanen"));

    expect(dialog().textContent).toContain("Aufgabe bearbeiten");
    expect(value("Titel")).toBe("Ablage sortieren");
  });

  it("plans from the menu of a row", async () => {
    show(<Inbox snapshot={list()} />);
    fireEvent.click(document.querySelector<HTMLElement>('[data-handle="task-1"]')!);
    await click(screen.getByText("Einplanen"));
    expect(dialog().textContent).toContain("Aufgabe einplanen");
  });

  it("keeps a half typed date when the block form would replace the task form", async () => {
    show(<Inbox snapshot={list()} />);
    await click(screen.getByRole("button", { name: "Ablage" }));
    await click(button("Mehr"));
    const date = within(dialog()).getByLabelText("Fällig am");
    Object.defineProperty(date, "validity", { value: { badInput: true } });
    await click(button("Einplanen"));
    expect(dialog().textContent).toContain("Aufgabe bearbeiten");
    expect(date.getAttribute("aria-invalid")).toBe("true");
  });

  it("loads the list again when the shown block ends and a later one exists", async () => {
    const ended = { ...planned, endsAt: "2026-12-31T12:00:00.000Z", more: 1 };
    show(<Inbox snapshot={list([{ ...task, planned: ended }])} />);
    await answered();
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
  });

  it("loads nothing again for the last block of a task", async () => {
    const ended = { ...planned, endsAt: "2026-12-31T12:00:00.000Z" };
    show(<Inbox snapshot={list([{ ...task, planned: ended }])} />);
    await answered();
    expect(loadSnapshot).not.toHaveBeenCalled();
  });

  it("names the second day of a block over midnight", () => {
    const night = { ...planned, startsAt: "2026-12-31T22:30:00.000Z", endsAt: "2026-12-31T23:30:00.000Z" };
    show(<Inbox snapshot={list([{ ...task, planned: night }])} />);
    expect(screen.getByRole("list", { name: "Offene Aufgaben" }).textContent).toContain(
      "Geplant: heute, 23:30 – 01.01.2027, 00:30",
    );
  });

  it("shows the planned time in the row and opens the form from there", async () => {
    const planned = {
      blockId: "block-9",
      startsAt: "2026-12-31T14:00:00.000Z",
      endsAt: "2026-12-31T14:30:00.000Z",
      version: 1,
      more: 2,
    };
    show(<Inbox snapshot={list([{ ...task, planned }])} />);
    expect(screen.getByRole("list", { name: "Offene Aufgaben" }).textContent).toContain(
      "Geplant: heute, 15:00 – 15:30+2",
    );
  });
});
