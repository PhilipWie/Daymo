import { describe, expect, it } from "vitest";

import type { EventView } from "@/features/calendar/types";
import type { BlockView } from "@/features/planning/types";
import type { TaskView } from "@/features/tasks/types";
import { instantOf } from "@/lib/due-date";

import { halfHourAt, phoneDone, phoneEntries, postponementOf, todayRows } from "./model";

const zone = "Europe/Berlin";
const day = "2027-05-03";
const now = instantOf(day, "12:00", zone);
const at = (time: string, date = day) => instantOf(date, time, zone).toISOString();

const task = (id: string, values: Partial<TaskView> = {}): TaskView => ({
  id,
  title: id,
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
  createdAt: "2027-01-01T00:00:00Z",
  version: 1,
  ...values,
});

const block = (taskId: string, start: string, end: string, id = `${taskId}-${start}`) =>
  ({ id, taskId, startsAt: at(start), endsAt: at(end), version: 2 }) as BlockView;

const rows = (open: TaskView[], blocks: BlockView[] = [], completed: TaskView[] = []) =>
  todayRows({ open, completed }, blocks, { now, timeZone: zone });
const ids = (list: ReturnType<typeof rows>["open"]) => list.map(({ task }) => task.id);

describe("todayRows", () => {
  it("puts overdue first, then by time, then the rest, each once", () => {
    const list = [
      task("untimed", { dueDate: day }),
      task("due-15", { dueDate: day, dueTime: "15:00" }),
      task("both", { dueDate: day, dueTime: "18:00" }),
      task("planned"),
      task("late-today", { dueDate: day, dueTime: "09:00" }),
      task("yesterday", { dueDate: "2027-05-02" }),
    ];
    const blocks = [block("both", "13:00", "14:00"), block("planned", "16:00", "17:00")];

    const { open } = rows(list, blocks);

    expect(ids(open)).toEqual(["yesterday", "late-today", "both", "due-15", "planned", "untimed"]);
    expect(open[2]!.task.planned?.startsAt).toBe(at("13:00"));
  });

  it("shows the coming block of a task, else its last one", () => {
    const blocks = [block("a", "08:00", "09:00"), block("a", "14:00", "15:00")];
    expect(rows([task("a")], blocks).open[0]!.task.planned?.startsAt).toBe(at("14:00"));
    expect(rows([task("a")], blocks.slice(0, 1)).open[0]!.task.planned?.startsAt).toBe(at("08:00"));
  });

  it("lists a subtask by itself only if its task does not belong to today", () => {
    const child = (id: string, values: Partial<TaskView> = {}) =>
      task(id, { parentId: "parent", ...values });
    const subtasks = [
      child("due", { dueDate: day }),
      child("other"),
      child("done", { status: "completed", completedAt: at("10:00") }),
      child("old", { status: "completed", completedAt: at("10:00", "2027-05-01") }),
    ];

    const own = rows([task("parent", { subtasks })]);
    expect(ids(own.open)).toEqual(["due"]);
    expect(own.open[0]!.parent?.id).toBe("parent");
    expect(ids(own.done)).toEqual(["done"]);

    const whole = rows([task("parent", { dueDate: day, subtasks })]);
    expect(ids(whole.open)).toEqual(["parent"]);
    expect(whole.done).toEqual([]);
  });

  it("leaves out an open task that no longer belongs to today", () => {
    expect(rows([task("moved", { dueDate: "2027-05-04" })]).open).toEqual([]);
  });
});

describe("a task with a block of today that has ended", () => {
  const ended = [block("a", "08:00", "09:00"), block("a", "10:00", "11:00")];
  const later = { startsAt: at("09:00", "2027-05-04"), endsAt: at("10:00", "2027-05-04") };
  const planned = { blockId: "next", version: 1, more: 0, ...later };

  it("leaves today if something later is arranged for it", () => {
    expect(rows([task("a", { dueDate: "2027-05-04" })], ended).open).toEqual([]);
    expect(rows([task("a", { planned })], ended).open).toEqual([]);
  });

  it("stays if nothing is, if it is due, or with a block that has not ended", () => {
    expect(ids(rows([task("a")], ended).open)).toEqual(["a"]);
    expect(ids(rows([task("a", { dueDate: day, planned })], ended).open)).toEqual(["a"]);
    const coming = [block("a", "11:00", "13:00")];
    expect(ids(rows([task("a", { dueDate: "2027-05-04" })], coming).open)).toEqual(["a"]);
  });

  it("counts only the blocks of the day", () => {
    const other = (date: string) =>
      ({ ...block("a", "10:00", "11:00"), startsAt: at("10:00", date), endsAt: at("11:00", date) });
    expect(ids(rows([task("a")], [other("2027-05-02")]).open)).toEqual([]);
    expect(ids(rows([task("a")], [other("2027-05-04")]).open)).toEqual([]);
    const night = { ...block("a", "10:00", "11:00"), startsAt: at("23:00", "2027-05-02") };
    expect(rows([task("a")], [night]).open[0]!.blocks).toHaveLength(1);
  });

  it("is judged for a subtask by itself", () => {
    const child = task("a", { parentId: "parent", dueDate: "2027-05-04" });
    expect(rows([task("parent", { subtasks: [child] })], ended).open).toEqual([]);
  });
});

it("leaves out a task that was completed on another day", () => {
  const old = task("old", { status: "completed", completedAt: at("10:00", "2027-05-02") });
  expect(rows([], [], [old]).done).toEqual([]);
});

describe("postponementOf", () => {
  it("moves the date of a due task and the blocks that have not ended", () => {
    const blocks = [block("a", "08:00", "09:00"), block("a", "14:00", "15:00", "coming")];
    const [row] = rows([task("a", { dueDate: day })], blocks).open;

    expect(postponementOf(row!, now, day)).toEqual({
      to: "2027-05-04",
      due: true,
      blocks: [
        { id: "a-08:00", version: 2 },
        { id: "coming", version: 2 },
      ],
      moved: ["coming"],
    });
  });

  it("moves the last block of a planned task whose blocks are over", () => {
    const blocks = [block("a", "07:00", "08:00"), block("a", "09:00", "10:00", "last")];
    const [row] = rows([task("a")], blocks).open;

    expect(postponementOf(row!, now, day)).toMatchObject({ due: false, moved: ["last"] });
  });
});

describe("halfHourAt", () => {
  // 8 to 21, 100 px an hour.
  const at = (x: number, width = 1300) => halfHourAt(x, width, 8 * 60, 21 * 60);

  it.each([
    [0, "8:00"],
    [49, "8:00"],
    [50, "8:30"],
    [275, "10:30"],
    [1299, "20:30"],
  ])("takes the half hour that starts at or before %s px", (x, time) => {
    const [hours, minutes] = time.split(":").map(Number);
    expect(at(x)).toBe(hours! * 60 + minutes!);
  });

  it("stays within the band, and takes its start without a width", () => {
    expect(at(-20)).toBe(8 * 60);
    expect(at(1300)).toBe(20 * 60 + 30);
    expect(at(2000)).toBe(20 * 60 + 30);
    expect(at(100, 0)).toBe(8 * 60);
  });
});

describe("phoneEntries", () => {
  const timed = (id: string, start: string, end: string, date = day) =>
    ({ id, allDay: false, startsAt: at(start, date), endsAt: at(end) }) as EventView;
  const allDay = (id: string, startDate: string, endDate: string) =>
    ({ id, allDay: true, startDate, endDate }) as EventView;
  // As the calendar has them: a block also as an entry among the events.
  const entries = (open: TaskView[], events: EventView[], blocks: BlockView[] = []) =>
    phoneEntries(
      rows(open, blocks).open,
      [...events, ...blocks.map((block) => ({ id: block.id, block }) as EventView)],
      { now, timeZone: zone },
    );
  const names = (list: ReturnType<typeof entries>) =>
    list.map((item) => (item.kind === "task" ? item.row.task.id : item.event.id));

  it("puts overdue first, then what has no time, then the rest by time", () => {
    const list = entries(
      [
        task("untimed", { dueDate: day }),
        task("due-17", { dueDate: day, dueTime: "17:00" }),
        task("planned"),
        task("yesterday", { dueDate: "2027-05-02" }),
        task("late-today", { dueDate: day, dueTime: "09:00" }),
      ],
      [timed("dinner", "19:00", "20:00"), timed("call", "13:00", "13:30"), allDay("trip", day, day)],
      [block("planned", "14:00", "15:00")],
    );

    expect(names(list)).toEqual([
      "yesterday",
      "late-today",
      "trip",
      "untimed",
      "call",
      "planned",
      "due-17",
      "dinner",
    ]);
    expect(list[0]).toMatchObject({ overdue: true, since: "2027-05-02" });
    // Due earlier today: overdue, with its time and no date.
    expect(list[1]).toMatchObject({ overdue: true, at: Date.parse(at("09:00")) });
    expect(list[1]).toHaveProperty("since", undefined);
  });

  it("takes the running or next block of a task before its due time", () => {
    const list = entries(
      [task("both", { dueDate: day, dueTime: "18:00" }), task("over", { dueDate: day })],
      [],
      [
        block("both", "08:00", "09:00"),
        block("both", "11:30", "12:30"),
        block("over", "08:00", "09:00"),
      ],
    );

    expect(names(list)).toEqual(["over", "both"]);
    expect(list[0]).not.toHaveProperty("at");
    expect(list[1]).toMatchObject({ at: Date.parse(at("11:30")) });
  });

  it("leaves out what is over, and blocks, and keeps what is running", () => {
    const list = entries(
      [],
      [
        timed("over", "09:00", "10:00"),
        timed("just-over", "11:00", "12:00"),
        timed("running", "11:00", "13:00"),
        timed("since-yesterday", "22:00", "13:00", "2027-05-02"),
        { ...timed("block", "14:00", "15:00"), block: block("x", "14:00", "15:00") },
        allDay("yesterday", "2027-05-02", "2027-05-02"),
      ],
    );

    expect(names(list)).toEqual(["since-yesterday", "running"]);
    expect(list[0]).toMatchObject({ until: Date.parse(at("13:00")) });
  });
});

describe("subtasks in phoneEntries", () => {
  const sub = (id: string, values: Partial<TaskView> = {}) =>
    task(id, { parentId: "parent", ...values });
  const list = (subtasks: TaskView[], blocks: BlockView[]) => {
    const parent = task("parent", { dueDate: day, subtasks });
    const events = blocks.map((block) => ({ id: block.id, block }) as EventView);
    return phoneEntries(rows([parent], blocks).open, events, { now, timeZone: zone }).flatMap(
      (item) => (item.kind === "task" ? item : []),
    );
  };

  it("gives a planned, a due and an overdue one their own line, each once", () => {
    const found = list(
      [
        sub("planned"),
        sub("due", { dueDate: day }),
        sub("overdue", { dueDate: "2027-05-02" }),
        sub("later", { dueDate: "2027-05-09" }),
        sub("ended"),
        sub("ended-later", { dueDate: "2027-05-09" }),
        sub("done", { dueDate: day, status: "completed" }),
      ],
      [
        block("planned", "14:00", "15:00"),
        block("planned", "16:00", "17:00"),
        block("ended", "08:00", "09:00"),
        block("ended-later", "08:00", "09:00"),
      ],
    );

    // A block that is over keeps it, without a time.
    expect(found.map(({ row }) => row.task.id)).toEqual([
      "overdue",
      "parent",
      "due",
      "ended",
      "planned",
    ]);
    expect(found.map(({ row }) => row.parent?.id)).toEqual([
      "parent",
      undefined,
      "parent",
      "parent",
      "parent",
    ]);
    expect(found[3]).not.toHaveProperty("at");
    expect(found[4]).toMatchObject({ at: Date.parse(at("14:00")) });
    expect(found[4]!.row.blocks).toHaveLength(2);
    expect(found[4]!.row.task.planned?.startsAt).toBe(at("14:00"));
  });

  it("takes those completed today to the done ones, each once", () => {
    const done = (id: string, completedAt?: string) =>
      sub(id, { status: "completed", completedAt });
    const open = task("parent", {
      dueDate: day,
      subtasks: [done("today", at("09:00")), done("before", at("09:00", "2027-05-02"))],
    });
    const closed = task("closed", {
      status: "completed",
      subtasks: [done("with-it")],
    });
    const other = task("other", { subtasks: [done("alone")] });
    const list = rows([open, other], [], [closed]);

    expect(phoneDone(list, [], { now, timeZone: zone }).map(({ task }) => task.id)).toEqual([
      "alone",
      "closed",
      "today",
      "with-it",
    ]);
  });

  it("lists one of an unlisted parent once", () => {
    const parent = task("parent", { subtasks: [sub("own", { dueDate: day })] });
    const found = phoneEntries(rows([parent]).open, [], { now, timeZone: zone });

    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ row: { task: { id: "own" }, parent: { id: "parent" } } });
  });
});

describe("times in phoneEntries", () => {
  const one = (item: TaskView, blocks: BlockView[], when = now) =>
    phoneEntries(
      todayRows({ open: [item], completed: [] }, blocks, { now: when, timeZone: zone }).open,
      blocks.map((block) => ({ id: block.id, block }) as EventView),
      { now: when, timeZone: zone },
    )[0];

  it("says when an overdue task was due, not when it is planned", () => {
    const late = task("late", { dueDate: day, dueTime: "09:00" });
    expect(one(late, [block("late", "14:00", "15:00")])).toMatchObject({
      overdue: true,
      at: Date.parse(at("09:00")),
    });
  });

  it("says until when a block of yesterday runs", () => {
    const night = { ...block("night", "23:00", "13:00"), startsAt: at("23:00", "2027-05-02") };
    const found = one(task("night"), [night]);
    expect(found).toMatchObject({ until: Date.parse(at("13:00")) });
    expect(found).not.toHaveProperty("at");
  });

  it("orders by the clock on a day with a daylight saving change", () => {
    // 2027-03-28: 02:00 is followed by 03:00 in Berlin.
    const date = "2027-03-28";
    const when = instantOf(date, "00:30", zone);
    const event = (id: string, start: string, end: string) =>
      ({ id, allDay: false, startsAt: at(start, date), endsAt: at(end, date) }) as EventView;
    const found = phoneEntries(
      todayRows(
        { open: [task("due", { dueDate: date, dueTime: "03:30" })], completed: [] },
        [],
        { now: when, timeZone: zone },
      ).open,
      [event("after", "04:00", "05:00"), event("before", "01:30", "03:15"), event("last", "23:30", "23:45")],
      { now: when, timeZone: zone },
    );

    expect(found.map((item) => (item.kind === "task" ? item.row.task.id : item.event.id))).toEqual([
      "before",
      "due",
      "after",
      "last",
    ]);
    // Two hours after midnight, not three.
    expect(found[1]).toMatchObject({ at: Date.parse("2027-03-28T01:30:00Z") });
  });
});
