// @vitest-environment jsdom
// Focus from the tasks and the time blocks: the features together.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendUndo } from "@/components/changes/api";
import { ChangesProvider, useChanges } from "@/components/changes/changes-provider";
import { FocusProvider, useFocus } from "@/features/focus/focus-provider";
import { FocusView } from "@/features/focus/focus-view";
import { statsOf } from "@/features/focus/test-stats";
import { FocusTotal, TaskFocusContext, type TaskFocus } from "@/features/focus/task-focus";
import type { FocusSnapshot } from "@/features/focus/state";
import { PlanningProvider, usePlanning } from "@/features/planning/planning-provider";
import { loadSnapshot, sendChange } from "@/features/tasks/api";
import { TaskRow } from "@/features/tasks/task-row";
import { TasksProvider, useTasks, useTaskState } from "@/features/tasks/tasks-provider";
import type { Snapshot, TaskView } from "@/features/tasks/types";
import type { FocusReply, ListedSessionView } from "@/lib/focus";
import de from "@/messages/de.json";

vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/features/tasks/api", () => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

const t = de.Focus.task;
const START = Date.parse("2027-05-03T12:00:00Z");
const iso = (time: number) => new Date(time).toISOString();
const name = (text: string, title: string) => text.replace("{title}", title);

function task(id: string, title: string, changes: Partial<TaskView> = {}): TaskView {
  return {
    id,
    title,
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
    position: 0,
    createdAt: iso(START),
    version: 1,
    ...changes,
  };
}

const rows = [
  task("filing", "Ablage", { subtasks: [task("sort", "Sortieren", { parentId: "filing" })] }),
  task("mail", "Post"),
  task("old", "Altes", { status: "completed" }),
  task("new", "Neues", { pending: true }),
];

type Sent = { type: string; id?: string; input: Record<string, unknown> };

let session: ListedSessionView | null;
let sent: Sent[];
let total: number;
let totals: number;
let lastTask: { id: string; title: string } | null;
/** Why the next start is refused. */
let refused: string | undefined;
/** Whether finishing fails. */
let broken: boolean;
/** Holds back the answers about totals. */
let gate: Promise<void> | undefined;

function made(changes: Partial<ListedSessionView> = {}): ListedSessionView {
  return {
    id: "one",
    kind: "focus",
    taskId: "mail",
    title: "Post",
    projectColor: null,
    taskInTrash: false,
    status: "running",
    plannedSeconds: 1500,
    startedAt: iso(Date.now()),
    pausedAt: null,
    pausedMs: 0,
    endedAt: null,
    version: 1,
    createdAt: iso(Date.now()),
    updatedAt: iso(Date.now()),
    ...changes,
  };
}

const state = () => ({
  now: iso(Date.now()),
  session,
  lengths: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 },
  rounds: 0,
  suggested: "focus" as const,
  lastTask,
});

function serve(body: Sent): FocusReply {
  const ok = (item: ListedSessionView | null): FocusReply => ({
    result: { status: "ok", item, changed: true, changeId: "change", versions: [] },
    state: state(),
  });
  if (body.type === "start") {
    if (session) {
      return { result: { status: "already_active", current: session }, state: state() };
    }
    if (refused && body.input.taskId) {
      lastTask = null;
      const reason = refused;
      return { result: { status: "invalid", reason, fields: [] }, state: state() };
    }
    const taskId = (body.input.taskId as string | undefined) ?? null;
    session = made({ id: body.input.id as string, taskId, title: taskId && "Ablage" });
    return ok(session);
  }
  if (broken) {
    return { result: { status: "invalid", reason: "session_over", fields: [] }, state: state() };
  }
  const ended = { ...session!, status: "completed" as const, endedAt: iso(Date.now()) };
  if (body.type === "finish") session = null;
  return ok(ended);
}

const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  const body = init.body ? (JSON.parse(init.body as string) as Sent) : undefined;
  if (body) sent.push(body);
  const asked = new URL(url, "http://daymo.test").searchParams.get("total");
  if (asked) totals++;
  if (asked) await gate;
  if (asked && total < 0) throw new TypeError("offline");
  const period = new URL(url, "http://daymo.test").searchParams.get("period");
  const stats = period ? statsOf([], Date.now()) : undefined;
  const value = body ? serve(body) : { state: state(), stats, ...(asked && { total }) };
  return { ok: true, status: 200, json: async () => value };
});

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(sendChange).mockReset();
  vi.mocked(loadSnapshot).mockImplementation(async () => rendered);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  session = null;
  sent = [];
  total = 0;
  totals = 0;
  lastTask = null;
  refused = undefined;
  broken = false;
  gate = undefined;
});
afterEach(async () => {
  // A step back that is on its way would block the next test.
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function wait(ms = 200) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  await act(() => vi.advanceTimersByTimeAsync(150));
}

let tasks: ReturnType<typeof useTasks>;
let planning: ReturnType<typeof usePlanning>;
let changes: ReturnType<typeof useChanges>;
const rendered: Snapshot = {
  readAt: 1,
  meta: { projects: [], tags: [], inboxOpen: 2, timeZone: "UTC" },
  lists: { inbox: { open: rows, completed: [], completedTotal: 0 } },
};

let focus: ReturnType<typeof useFocus>;
function List({ initial }: { initial: FocusSnapshot }) {
  const timer = useFocus(initial);
  const value = useTasks();
  const plan = usePlanning();
  const shared = useChanges();
  useEffect(() => {
    tasks = value;
    planning = plan;
    changes = shared;
    focus = timer;
  });
  const state = useTaskState(rendered, "inbox");
  return (
    <ul>
      {state.lists.inbox!.open.map((each) => (
        <TaskRow
          key={each.id}
          task={each}
          now={new Date(START)}
          timeZone="UTC"
          tags={[]}
          expanded={each.id === "filing"}
          onExpand={() => {}}
          onMove={() => {}}
          onToggle={value.toggle}
          onToggleSubtask={(_, subtask) => value.toggle(subtask)}
          onOpen={value.openTask}
          announce={() => {}}
        />
      ))}
    </ul>
  );
}

async function open(page: "list" | "focus" = "list") {
  const initial: FocusSnapshot = { state: state(), day: [], timeZone: "UTC" };
  render(
    <NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
      <ChangesProvider>
        <FocusProvider>
          <PlanningProvider>
            <TasksProvider>
              <main>
                {page === "list" ? (
                  <List initial={initial} />
                ) : (
                  <FocusView initial={initial} stats={statsOf([], START)} />
                )}
              </main>
            </TasksProvider>
          </PlanningProvider>
        </FocusProvider>
      </ChangesProvider>
    </NextIntlClientProvider>,
  );
  await wait();
}

const click = async (element: HTMLElement) => {
  fireEvent.click(element);
  await wait();
};
const button = (label: string) => screen.getByRole("button", { name: label });
const play = (title: string) => button(name(t.start, title));
const link = (title: string) => screen.getByRole("link", { name: name(t.active, title) });
const row = (id: string) => document.querySelector<HTMLElement>(`[data-task="${id}"]`)!;
const message = (text: string) => screen.queryByText(text, { selector: "p:not([role])" });
/** Presses a button of the question, later than a double click would. */
const answer = async (label: string) => {
  await wait();
  await click(button(label));
};
const openTask = async (id: string) => {
  await act(async () => tasks.openTask(rows.find((each) => each.id === id)!));
  await wait();
};
const types = () => sent.map((each) => each.type);
const dialog = () => screen.getByRole("dialog");
/** The focus of the task is under "More". */
const openMore = () => click(within(dialog()).getByRole("button", { name: "Mehr" }));

describe("from a row", () => {
  it("starts at once with the settings, links to the timer and marks the row", async () => {
    await open();
    expect(screen.queryByRole("button", { name: name(t.start, "Altes") })).toBeNull();
    expect(screen.queryByRole("button", { name: name(t.start, "Neues") })).toBeNull();
    expect(screen.queryByRole("button", { name: name(t.start, "Sortieren") })).toBeNull();

    play("Ablage").focus();
    await click(play("Ablage"));
    expect(sent).toMatchObject([{ type: "start", input: { kind: "focus", taskId: "filing" } }]);
    expect(sent[0]!.input.minutes).toBeUndefined();
    expect(message(name(t.started, "Ablage"))).not.toBeNull();
    expect(screen.getByRole("link", { name: t.toTimer }).getAttribute("href")).toBe("/focus");
    expect(link("Ablage").getAttribute("href")).toBe("/focus");
    expect(document.activeElement).toBe(link("Ablage"));
    expect(row("filing").textContent).toContain(t.activeShort);
    expect(row("mail").textContent).not.toContain(t.activeShort);
  });

  it("asks before it replaces a session, and keeps it if wanted", async () => {
    session = made();
    await open();
    play("Ablage").focus();
    await click(play("Ablage"));
    expect(dialog().textContent).toContain("Post");
    expect(document.activeElement).toBe(button(t.question.keep));

    await click(button(t.question.keep));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toEqual([]);
    expect(document.activeElement).toBe(play("Ablage"));
  });

  it("takes the history entry of the question away with it", async () => {
    session = made();
    await open();
    const push = vi.spyOn(window.history, "pushState");
    const back = vi.spyOn(window.history, "back");
    await click(play("Ablage"));
    expect(push).toHaveBeenCalledTimes(1);
    await click(button(t.question.keep));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("ignores the second tap of a double tap on the question", async () => {
    session = made();
    await open();
    fireEvent.click(play("Ablage"));
    await act(() => vi.advanceTimersByTimeAsync(100));
    await click(button(t.question.replace));
    expect(sent).toEqual([]);
    expect(dialog()).not.toBeNull();
    await answer(t.question.replace);
    expect(types()).toEqual(["finish", "start"]);
  });

  it("ignores a press right after the session became another one", async () => {
    session = made();
    await open();
    await click(play("Ablage"));
    await wait(600);
    session = made({ id: "two" });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(dialog().textContent).toContain(t.question.changed);
    fireEvent.click(button(t.question.replace));
    expect(sent).toEqual([]);
    await wait();
    await answer(t.question.replace);
    expect(sent[0]).toMatchObject({ type: "finish", id: "two" });
  });

  it("is not covered by an older error", async () => {
    session = made();
    await open();
    await act(async () => changes.report("Alter Fehler"));
    await click(play("Ablage"));
    expect(screen.queryByText("Alter Fehler", { selector: "p:not([role])" })).toBeNull();
  });

  it("says that the old session was finished if the task is gone by then", async () => {
    session = made();
    refused = "task_completed";
    await open();
    await click(play("Ablage"));
    await answer(t.question.replace);
    expect(types()).toEqual(["finish", "start"]);
    expect(message(t.replacedGone)).not.toBeNull();
  });

  // Finding 4: the press must not count anymore long after.
  it.each(["kept", "started"])("leaves the focus alone much later (%s)", async (way) => {
    if (way === "kept") session = made();
    await open();
    await click(play("Ablage"));
    if (way === "kept") {
      await click(button(t.question.keep));
      session = made({ id: "two", taskId: "filing", title: "Ablage" });
      await wait(30_000);
    }
    (document.activeElement as HTMLElement).blur();
    session = null;
    await wait(30_000);
    expect(play("Ablage")).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("gives later dialogs their entry after the second click of a double click", async () => {
    await open();
    await click(play("Ablage"));
    fireEvent.click(link("Ablage"), { detail: 2 });
    const push = vi.spyOn(window.history, "pushState");
    await openTask("mail");
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("finishes and starts, one after the other", async () => {
    session = made();
    await open();
    play("Ablage").focus();
    await click(play("Ablage"));
    await answer(t.question.replace);
    expect(types()).toEqual(["finish", "start"]);
    expect(sent[1]!.input.taskId).toBe("filing");
    expect(document.activeElement).toBe(link("Ablage"));
  });

  it("starts nothing if finishing did not work", async () => {
    session = made();
    broken = true;
    await open();
    await click(play("Ablage"));
    await answer(t.question.replace);
    expect(types()).toEqual(["finish"]);
  });

  it("says that the session ended or is another one by now", async () => {
    session = made({ kind: "short_break", taskId: null, title: null });
    await open();
    await click(play("Ablage"));
    expect(dialog().textContent).toContain(t.question.break);

    session = made({ id: "two", taskId: null, title: null });
    await wait(30_000);
    expect(dialog().textContent).toContain(t.question.changed);
    expect(dialog().textContent).toContain(t.question.noTask);

    session = null;
    await wait(30_000);
    expect(dialog().textContent).toContain(t.question.ended);
    expect(sent).toEqual([]);
    await answer(t.question.startNow);
    expect(types()).toEqual(["start"]);
  });

  it("offers nothing to replace if the task got into focus meanwhile", async () => {
    session = made();
    await open();
    await click(play("Ablage"));
    session = made({ id: "two", taskId: "filing", title: "Ablage" });
    await wait(30_000);
    expect(dialog().textContent).toContain(name(t.question.already, "Ablage"));
    expect(screen.queryByRole("button", { name: t.question.replace })).toBeNull();
  });
});

describe("from the dialog of a task", () => {
  it("starts and shows the total, also after a finish and an undo", async () => {
    total = 5_100;
    await open();
    // No row asks for it.
    expect(totals).toBe(0);
    await openTask("filing");
    await openMore();
    expect(totals).toBe(1);
    const text = () => dialog().textContent;
    expect(text()).toContain("Fokuszeit: 1 Std. 25 Min.");

    await click(within(dialog()).getByRole("button", { name: name(t.start, "Ablage") }));
    expect(text()).toContain(t.totalRunning);
    expect(text()).toContain("Fokuszeit: 1 Std. 25 Min.");

    // Another task is started instead, which ends this one.
    total = 6_600;
    await click(within(row("mail")).getByRole("button", { name: name(t.start, "Post") }));
    await answer(t.question.replace);
    session = made({ id: "three" });
    await wait(30_000);
    expect(text()).toContain("Fokuszeit: 1 Std. 50 Min.");

    total = 0;
    vi.mocked(sendUndo).mockResolvedValue({
      outcome: { status: "ok", changeId: "undo", versions: [] },
    });
    await act(async () => changes.history.undo("change", "Ablage"));
    await wait();
    expect(text()).not.toContain("Fokuszeit");
  });

  it("shows no number if it cannot be read, and none for a subtask that runs", async () => {
    total = -1;
    await open();
    await openTask("filing");
    expect(dialog().textContent).not.toContain("Fokuszeit");
    session = made({ taskId: "sort", taskParentId: "filing" });
    await wait(30_000);
    expect(dialog().textContent).toContain(t.totalRunning);
  });

  it("reads the total again after a session was removed", async () => {
    total = 120;
    await open();
    await openTask("mail");
    expect(dialog().textContent).toContain("Fokuszeit: 2 Min.");
    total = 0;
    await act(async () => void focus.act({ type: "remove", id: "one", version: 1 }, "Post"));
    await wait();
    expect(types()).toEqual(["remove"]);
    expect(dialog().textContent).not.toContain("Fokuszeit");
  });

  it("closes on the way to the timer, unless input would be lost", async () => {
    session = made();
    await open();
    await openTask("mail");
    await openMore();
    const title = within(dialog()).getByRole("textbox", { name: de.Tasks.field.title });
    fireEvent.change(title, { target: { value: "Post holen" } });
    const toTimer = () => within(dialog()).getByRole("link", { name: name(t.active, "Post") });
    expect(fireEvent.click(toTimer())).toBe(false);
    await wait();
    expect(dialog().textContent).toContain(de.Tasks.discardQuestion);
    // The page stayed, so the entry goes with the dialog.
    const back = vi.spyOn(window.history, "back");
    await click(within(dialog()).getByRole("button", { name: de.Tasks.discard }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("does the same for the link of the message", async () => {
    await open();
    await openTask("mail");
    await openMore();
    const title = within(dialog()).getByRole("textbox", { name: de.Tasks.field.title });
    await click(within(dialog()).getByRole("button", { name: name(t.start, "Post") }));
    fireEvent.change(title, { target: { value: "Post holen" } });
    await click(screen.getByRole("link", { name: t.toTimer }));
    expect(dialog().textContent).toContain(de.Tasks.discardQuestion);
    const back = vi.spyOn(window.history, "back");
    await click(within(dialog()).getByRole("button", { name: de.Tasks.discard }));
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe("the total alone", () => {
  const context: TaskFocus = {
    session: null,
    confirmed: null,
    changes: 0,
    busy: false,
    focusOn: () => {},
    offerFinish: () => undefined,
  };
  const total_ = (subtasks: string[], estimateMinutes?: number, running = false) => (
    <NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
      <TaskFocusContext value={running ? { ...context, session: made() } : context}>
        <FocusTotal
          task={{ id: "mail", estimateMinutes, subtasks: subtasks.map((id) => ({ id })) }}
        />
      </TaskFocusContext>
    </NextIntlClientProvider>
  );
  const text = () => document.body.textContent;

  it("shows the estimate beside a total, not alone", async () => {
    render(total_([], 120));
    await wait();
    expect(text()).toBe("");
    total = 5_100;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await wait();
    expect(text()).toBe("Fokuszeit: 1 Std. 25 Min. von geschätzt 2 Std.");
  });

  it("shows the finished total while a session runs", async () => {
    total = 120;
    render(total_([], undefined, true));
    await wait();
    expect(text()).toBe(`Fokuszeit: 2 Min.${t.totalRunning}`);
  });

  it("reads again for other subtasks, with one request at a time", async () => {
    total = 120;
    const view = render(total_(["a"]));
    await wait();
    let open_!: () => void;
    gate = new Promise((done) => (open_ = done));
    view.rerender(total_(["a", "b"]));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(totals).toBe(2);
    total = 180;
    await act(async () => open_());
    await wait();
    expect(totals).toBe(3);
    expect(text()).toBe("Fokuszeit: 3 Min.");
  });
});

describe("from the dialog of a time block", () => {
  const block = {
    id: "block",
    taskId: "filing",
    title: "Ablage",
    startsAt: iso(START),
    endsAt: iso(START + 1_800_000),
    version: 1,
  };

  it("starts focus for its task, and offers nothing for a completed one", async () => {
    await open();
    await act(async () => planning.openBlock(block, "UTC"));
    await click(within(dialog()).getByRole("button", { name: name(t.start, "Ablage") }));
    expect(sent).toMatchObject([{ type: "start", input: { taskId: "filing" } }]);
    expect(within(dialog()).getByRole("link", { name: name(t.active, "Ablage") })).not.toBeNull();

    await click(within(dialog()).getByRole("button", { name: de.Common.close }));
    await act(async () => planning.openBlock({ ...block, completed: true }, "UTC"));
    expect(within(dialog()).queryByRole("button", { name: /Fokus/ })).toBeNull();
  });
});

describe("completing the task in focus", () => {
  const completed = () =>
    vi.mocked(sendChange).mockResolvedValue({
      outcome: {
        status: "ok",
        item: task("filing", "Ablage", { status: "completed", version: 2 }),
        changed: true,
        changeId: "done",
        versions: [],
      },
    });

  it("offers to finish it beside the undo, also for a subtask of it", async () => {
    session = made({ taskId: "sort", title: "Sortieren", taskParentId: "filing" });
    completed();
    await open();
    await click(within(row("filing")).getAllByRole("checkbox")[0]!);
    expect(sent).toEqual([]);
    expect(button(de.History.undo)).not.toBeNull();

    button(t.finish).focus();
    await click(button(t.finish));
    expect(types()).toEqual(["finish"]);
    expect(screen.queryByRole("button", { name: t.finish })).toBeNull();
    expect(document.activeElement).toBe(button(de.History.undo));
  });

  it("offers nothing for another task", async () => {
    session = made();
    completed();
    await open();
    await click(within(row("filing")).getAllByRole("checkbox")[0]!);
    expect(button(de.History.undo)).not.toBeNull();
    expect(screen.queryByRole("button", { name: t.finish })).toBeNull();
  });
});

describe("the task between rounds", () => {
  const start = async () => click(button(de.Focus.start));
  /** The task that the line at the top names. */
  const chosen = () =>
    within(screen.getByRole("region", { name: de.Focus.newSession })).queryByText("Ablage");
  const remove = async () => {
    await click(button(de.Focus.setup));
    await click(button(de.Focus.picker.clear));
    await click(button(de.Common.close));
  };

  it("is proposed on the focus page, and can be removed", async () => {
    lastTask = { id: "filing", title: "Ablage" };
    await open("focus");
    expect(chosen()).not.toBeNull();
    await start();
    expect(sent[0]!.input.taskId).toBe("filing");
  });

  it("stays removed", async () => {
    lastTask = { id: "filing", title: "Ablage" };
    await open("focus");
    await remove();
    expect(chosen()).toBeNull();
    await start();
    expect(sent[0]!.input.taskId).toBeUndefined();
  });

  it("stays removed for the next round, from the message and on the page", async () => {
    lastTask = { id: "filing", title: "Ablage" };
    await open("focus");
    await remove();
    await start();
    session = { ...session!, plannedSeconds: 60 };
    setTimeout(() => (session = null), 59_000);
    await wait(61_000);
    expect(chosen()).toBeNull();
    await click(button(de.Focus.timeUp.start.focus));
    expect(types()).toEqual(["start", "start"]);
    expect(sent[1]!.input.taskId).toBeUndefined();
  });

  it.each(["task_completed", "task_not_found"])(
    "starts without it only after another press (%s)",
    async (reason) => {
      lastTask = { id: "filing", title: "Ablage" };
      refused = reason;
      await open("focus");
      await start();
      expect(types()).toEqual(["start"]);
      expect(screen.getByText(t.goneForm, { selector: "p:not([role])" })).not.toBeNull();
      expect(chosen()).toBeNull();
      await start();
      expect(sent[1]!.input.taskId).toBeUndefined();
    },
  );

  it.each([false, true])(
    "comes with the next round from the message (gone meanwhile: %s)",
    async (gone) => {
      session = made({ kind: "short_break", taskId: null, title: null, plannedSeconds: 60 });
      lastTask = { id: "filing", title: "Ablage" };
      await open("focus");
      setTimeout(() => (session = null), 59_000);
      await wait(61_000);
      if (gone) refused = "task_completed";
      await click(button(de.Focus.timeUp.start.focus));
      expect(sent[0]!.input.taskId).toBe("filing");
      if (!gone) return;
      expect(message(t.gone)).not.toBeNull();
      expect(sent).toHaveLength(1);
      await click(button(t.startWithout));
      expect(sent[1]!.input.taskId).toBeUndefined();
    },
  );
});
