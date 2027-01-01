import { describe, expect, it } from "vitest";

import type { BlockView } from "@/features/planning/types";
import type { TaskView } from "@/features/tasks/types";

import { dueEvent, taskOfDue, toDue, withBlocks, type TaskMark } from "./blocks";
import { layoutDay } from "./layout";
import { dayItems } from "./rows";
import { dueTask, timed } from "./test-events";
import type { CalendarSnapshot, DueTaskView } from "./types";

const zone = "Europe/Berlin";

const at = (id: string, date: string, time: string, values: Partial<DueTaskView> = {}) => ({
  ...dueTask(id, date, time),
  ...values,
});

const times = (task: DueTaskView) => {
  const { startsAt, endsAt } = dueEvent(task, zone);
  return [startsAt, endsAt];
};

const snapshot = (tasks: DueTaskView[], blocks: BlockView[] = []): CalendarSnapshot => ({
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: zone,
  series: {},
  events: [],
  tasks,
  blocks,
});

const block = (taskId: string, startsAt: string, endsAt: string): BlockView => ({
  id: `block-${taskId}`,
  taskId,
  title: taskId,
  startsAt,
  endsAt,
  version: 1,
  completed: false,
  priority: "none",
  taskVersion: 1,
  parentId: null,
  recurrenceRule: null,
  projectId: null,
  projectName: null,
  projectColor: null,
});

describe("a due task on the time axis", () => {
  it("lasts as long as its estimate, else half an hour", () => {
    expect(times(at("a", "2026-12-31", "17:00:00"))).toEqual([
      "2026-12-31T16:00:00.000Z",
      "2026-12-31T16:30:00.000Z",
    ]);
    expect(times(at("a", "2026-12-31", "17:00:00", { estimateMinutes: 90 }))[1]).toBe(
      "2026-12-31T17:30:00.000Z",
    );
  });

  it("stands at its time on the clock on the day that the clock goes forward", () => {
    // 28 March 2027 has no 02:00 to 03:00 in Berlin.
    const day = at("a", "2027-03-28", "17:00:00", { estimateMinutes: 60 });
    expect(times(day)).toEqual(["2027-03-28T15:00:00.000Z", "2027-03-28T16:00:00.000Z"]);
    expect(times(at("b", "2027-03-28", "02:30:00"))[0]).toBe("2027-03-28T01:30:00.000Z");
    const [piece] = layoutDay([dueEvent(day, zone)], "2027-03-28", zone);
    expect([piece!.start, piece!.end]).toEqual([17 * 60, 18 * 60]);
  });

  it("goes on over midnight, on both days as an event does", () => {
    const late = dueEvent(at("a", "2026-12-31", "23:00:00", { estimateMinutes: 600 }), zone);
    expect(late.endsAt).toBe("2027-01-01T08:00:00.000Z");
    const first = layoutDay([late], "2026-12-31", zone)[0]!;
    const second = layoutDay([late], "2027-01-01", zone)[0]!;
    expect([first.start, first.end, first.continuesAfter]).toEqual([23 * 60, 24 * 60, true]);
    expect([second.start, second.end, second.continuesBefore]).toEqual([0, 9 * 60, true]);
  });

  it("stays on the axis with a whole day or more", () => {
    const whole = dueEvent(at("b", "2026-12-31", "00:00:00", { estimateMinutes: 10_000 }), zone);
    expect(layoutDay([whole], "2026-12-31", zone)).toHaveLength(1);
  });
});

describe("withBlocks and due tasks", () => {
  const titles = (shown: CalendarSnapshot) => [
    ...shown.events.map((event) => event.title),
    ...shown.tasks.map((task) => task.title),
  ];

  it("puts those with a time among the events", () => {
    const shown = withBlocks(
      snapshot([at("timed", "2026-12-31", "17:00:00"), dueTask("any", "2026-12-31")]),
      [],
      [],
    );
    expect(shown.events.map((event) => [event.title, !!event.due])).toEqual([["timed", true]]);
    expect(shown.tasks.map((task) => task.id)).toEqual(["any"]);
  });

  it("shows only the block of a task that is planned on its due day", () => {
    const tasks = [at("a", "2026-12-31", "17:00:00"), dueTask("b", "2026-12-31")];
    const blocks = [
      block("a", "2026-12-31T09:00:00.000Z", "2026-12-31T10:00:00.000Z"),
      block("b", "2026-12-31T09:00:00.000Z", "2026-12-31T10:00:00.000Z"),
    ];
    expect(titles(withBlocks(snapshot(tasks, blocks), [], []))).toEqual(["a", "b"]);
    const pending = withBlocks(
      snapshot(tasks),
      blocks.map(({ id, taskId, title, startsAt, endsAt }) => ({
        type: "create" as const,
        id,
        taskId,
        title,
        startsAt,
        endsAt,
      })),
      [],
    );
    expect(pending.events.every((event) => event.block)).toBe(true);
    expect(pending.tasks).toEqual([]);
    // A block on another day does not count.
    const other = block("a", "2026-12-30T09:00:00.000Z", "2026-12-30T10:00:00.000Z");
    expect(titles(withBlocks(snapshot([tasks[0]!], [other]), [], []))).toEqual(["a", "a"]);
  });

  it("has all entries of a day of the month in the order of time", () => {
    const events = [
      timed("Spät", "2026-12-31T18:00", "2026-12-31T19:00"),
      timed("Früh", "2026-12-31T09:00", "2026-12-31T10:00"),
    ];
    const shown = withBlocks(
      { ...snapshot([at("Mittag", "2026-12-31", "12:00:00")]), events },
      [],
      [],
    );
    const [day] = dayItems(shown.events, shown.tasks, ["2026-12-31"], zone);
    expect(day!.items.map((item) => (item.kind === "task" ? "" : item.event.title))).toEqual([
      "Früh",
      "Mittag",
      "Spät",
    ]);
  });

  const marked = (tasks: DueTaskView[], ...marks: TaskMark[]) =>
    withBlocks(snapshot(tasks), [], marks);

  it("ticks, moves and removes with what was done to the task", () => {
    const task = at("a", "2026-12-31", "17:00:00");
    const subtask = at("s", "2026-12-31", "18:00:00", { parent: { id: "a", title: "a" } });
    const done = marked([task, subtask], { id: "a", type: "complete" });
    expect(done.events.map((event) => event.completed)).toEqual([true, true]);
    const open = marked(
      [{ ...task, completed: true }, { ...subtask, completed: true }],
      { id: "s", type: "reopen" },
    );
    expect(open.events.map((event) => event.completed)).toEqual([false, false]);
    const moved = marked([task], {
      id: "a",
      type: "update",
      values: { dueDate: "2027-01-02", dueTime: "09:15", estimateMinutes: 45 },
    });
    expect(moved.events[0]).toMatchObject({
      startsAt: "2027-01-02T08:15:00.000Z",
      endsAt: "2027-01-02T09:00:00.000Z",
    });
    const untimed = marked([task], { id: "a", type: "update", values: { dueTime: null } });
    expect(untimed.tasks).toHaveLength(1);
    expect(untimed.events).toEqual([]);
    expect(titles(marked([task, subtask], { id: "a", type: "trash" }))).toEqual([]);
  });

  it("adds a changed task to days that did not have it only when it is whole", () => {
    const whole: TaskView = { ...taskOfDue(at("a", "2026-12-31", "17:00:00")), createdAt: "2026" };
    expect(titles(marked([], { id: "a", type: "update", values: whole }))).toEqual(["a"]);
    expect(titles(marked([], { id: "a", type: "update", values: { dueDate: "2026-12-31" } }))).toEqual(
      [],
    );
  });

  it("leaves events as they are", () => {
    const event = timed("Termin", "2026-12-31T09:00", "2026-12-31T10:00");
    const shown = withBlocks({ ...snapshot([]), events: [event] }, [], []);
    expect(shown.events).toEqual([event]);
  });
});

it("names the parent of a subtask that is made a due task", () => {
  const task = { id: "sub", title: "Sub", status: "open", priority: "none", version: 1 } as const;
  const made = toDue(
    { ...task, dueDate: "2026-12-31", dueTime: null, parentId: "top", projectId: null } as TaskView,
    [],
  );
  expect(made[0]!.parent?.id).toBe("top");
});

it("is cut at midnight where its block is on the second day", () => {
  const block: BlockView = {
    id: "block",
    taskId: "a",
    title: "a",
    startsAt: "2027-01-01T09:00:00.000Z",
    endsAt: "2027-01-01T10:00:00.000Z",
    version: 1,
    taskVersion: 1,
    completed: false,
    priority: "none",
    parentId: null,
    recurrenceRule: null,
    projectId: null,
    projectName: null,
    projectColor: null,
  };
  const late = at("a", "2026-12-31", "23:00:00", { estimateMinutes: 600 });
  const shown = withBlocks(snapshot([late], [block]), [], []);
  const due = shown.events.find((event) => event.due)!;
  expect(due.endsAt).toBe("2026-12-31T23:00:00.000Z");
  expect(layoutDay(shown.events, "2027-01-01", zone).map((piece) => !!piece.event.due)).toEqual([
    false,
  ]);
});
