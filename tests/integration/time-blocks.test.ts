// Time blocks against a real database: the services, undo, the trash and history.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadItem } from "@/server/services/records";
import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";
import * as blocks from "@/server/services/time-blocks";
import * as trash from "@/server/services/trash";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase, value } from "./support/services";

let database: ServiceDatabase;
beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
});

const h = helpers(() => database);
const { db, query, done, task, project, getTask, undo, undone, history, entry, auditCount } = h;

const unknownId = "0198a000-0000-7000-8000-000000000000";
const otherId = "0198a000-0000-7000-8000-000000000001";

const create = (input: object) => blocks.createBlock("ui", input, db());
const update = (id: string, input: object) => blocks.updateBlock("ui", id, input, db());
const remove = (id: string, input: object = {}) => blocks.removeBlock("ui", id, input, db());

/** An hour on 2027-05-03 from 09:00 in Berlin, unless the input says otherwise. */
const plan = async (taskId: string, input: object = {}) =>
  done<blocks.TimeBlock>(create({ taskId, start: "2027-05-03T09:00", minutes: 60, ...input }));

const get = (id: string) => loadItem(db(), "time_block", id);
const times = (block: { startsAt: Date; endsAt: Date }) => [
  block.startsAt.toISOString(),
  block.endsAt.toISOString(),
];
const stored = async (id: string) => times((await get(id))!);

const listed = async (from = "2027-05-01", to = "2027-05-31", timeZone?: string) =>
  value(await blocks.listBlocks("ui", { from, to, timeZone }, db()));
const listedIds = async () => (await listed()).map((block) => block.id);

const before = new Date("2027-05-01T00:00:00Z");
const unplanned = async (now = before) =>
  value(await blocks.listUnplanned("ui", { now }, db()));
const unplannedTitles = async (now?: Date) => (await unplanned(now)).tasks.map((t) => t.title);

/** The audit rows of blocks that still have content. */
const blockContent = () =>
  query(
    "select 1 from audit_log where entity_type = 'time_block' and (before is not null or after is not null)",
  );

const trashTask = (id: string) => done(tasks.trashTask("ui", id, {}, db()));
const restoreTask = (id: string) => done(tasks.restoreTask("ui", id, {}, db()));
const deleteForGood = async (kind: "task" | "project", id: string) => {
  const { entries } = value(await trash.listTrash("ui", {}, db()));
  const { mark } = entries.find((found) => found.id === id)!;
  const run = kind === "task" ? trash.deleteTaskForGood : trash.deleteProjectForGood;
  return done(run("ui", id, { mark }, db()));
};

describe("createBlock", () => {
  it("takes local times in the zone of the user, or in another one", async () => {
    const { id } = await task();
    expect(times((await plan(id)).value)).toEqual([
      "2027-05-03T07:00:00.000Z",
      "2027-05-03T08:00:00.000Z",
    ]);
    const other = await plan(id, {
      timeZone: "America/New_York",
      end: "2027-05-03T11:30",
      minutes: undefined,
    });
    expect(times(other.value)).toEqual(["2027-05-03T13:00:00.000Z", "2027-05-03T15:30:00.000Z"]);
  });

  it("gives the same block for the same ID again", async () => {
    const { id } = await task();
    const input = { id: otherId, taskId: id, start: "2027-05-03T09:00", minutes: 30 };
    const first = await done<blocks.TimeBlock>(create(input));
    const again = await create({ ...input, minutes: 90 });
    expect(again).toMatchObject({ status: "ok", value: first.value, changeId: null });
  });

  it("does not bring a removed block back by a repeated request", async () => {
    const { id } = await task();
    await plan(id, { id: otherId });
    await done(remove(otherId));
    const input = { id: otherId, taskId: id, start: "2027-05-03T09:00", minutes: 30 };
    expect(await create(input)).toEqual({ status: "not_found" });
  });

  it("refuses an ID of another kind, also a block ID for a task", async () => {
    const { id } = await task();
    expect(await create({ id, taskId: id, start: "2027-05-03T09:00", minutes: 30 })).toMatchObject({
      status: "invalid",
      fields: ["id"],
    });
    const block = (await plan(id)).value;
    expect(await tasks.createTask("ui", { id: block.id, title: "T" }, db())).toMatchObject({
      status: "invalid",
    });
  });

  it("plans only for an open task outside the trash, also a subtask", async () => {
    const parent = await task();
    const child = await task({ parentId: parent.id });
    await plan(child.id);
    const input = { start: "2027-05-03T09:00", minutes: 30 };
    expect(await create({ ...input, taskId: unknownId })).toMatchObject({
      reason: "task_not_found",
    });
    await done(tasks.completeTask("ui", child.id, {}, db()));
    expect(await create({ ...input, taskId: child.id })).toMatchObject({
      reason: "task_completed",
    });
    await trashTask(parent.id);
    expect(await create({ ...input, taskId: parent.id })).toMatchObject({
      reason: "task_not_found",
    });
  });

  it.each([
    [{}],
    [{ minutes: 0 }],
    [{ minutes: 1441 }],
    [{ minutes: 30, end: "2027-05-03T10:00" }],
    [{ minutes: 30, start: "2027-05-03" }],
    [{ minutes: 30, timeZone: "Mars/Olympus" }],
    [{ minutes: 30, title: "no text" }],
  ])("refuses %j", async (input) => {
    const { id } = await task();
    const result = await create({ taskId: id, start: "2027-05-03T09:00", ...input });
    expect(result).toMatchObject({ status: "invalid", reason: "invalid_input" });
  });

  it("keeps a block between nothing and 24 hours", async () => {
    const { id } = await task();
    const at = { taskId: id, start: "2027-05-03T09:00" };
    expect(await create({ ...at, end: "2027-05-03T09:00" })).toMatchObject({
      reason: "end_before_start",
    });
    expect(await create({ ...at, end: "2027-05-03T08:00" })).toMatchObject({
      reason: "end_before_start",
    });
    expect(await create({ ...at, end: "2027-05-04T09:01" })).toMatchObject({
      reason: "block_too_long",
    });
    await done(create({ ...at, end: "2027-05-04T09:00" }));
  });

  it("follows the clock changes as events do", async () => {
    const { id } = await task();
    const spring = async (input: object) => times((await plan(id, input)).value);
    // Over the skipped hour, a length is elapsed time and an end is local.
    expect(await spring({ start: "2027-03-28T01:30" })).toEqual([
      "2027-03-28T00:30:00.000Z",
      "2027-03-28T01:30:00.000Z",
    ]);
    expect(
      await spring({ start: "2027-03-28T01:00", end: "2027-03-28T04:00", minutes: undefined }),
    ).toEqual(["2027-03-28T00:00:00.000Z", "2027-03-28T02:00:00.000Z"]);
    // A skipped time moves forward.
    expect((await spring({ start: "2027-03-28T02:30" }))[0]).toBe("2027-03-28T01:30:00.000Z");
    // A time that exists twice is the first one.
    expect(await spring({ start: "2027-10-31T02:30" })).toEqual([
      "2027-10-31T00:30:00.000Z",
      "2027-10-31T01:30:00.000Z",
    ]);
    // A day of 25 hours is too long.
    const day = { taskId: id, start: "2027-10-31T00:00", end: "2027-11-01T00:00" };
    expect(await create(day)).toMatchObject({ reason: "block_too_long" });
  });
});

describe("updateBlock", () => {
  it("keeps the length when only the start moves, over a clock change too", async () => {
    const { id } = await task();
    const block = (await plan(id, { minutes: 90 })).value;
    await done(update(block.id, { start: "2027-10-31T01:30" }));
    expect(await stored(block.id)).toEqual([
      "2027-10-30T23:30:00.000Z",
      "2027-10-31T01:00:00.000Z",
    ]);
    await done(update(block.id, { start: "2027-03-28T01:30" }));
    expect(await stored(block.id)).toEqual([
      "2027-03-28T00:30:00.000Z",
      "2027-03-28T02:00:00.000Z",
    ]);
  });

  it("changes the end, the length, or both, in any zone", async () => {
    const { id } = await task();
    const block = (await plan(id)).value;
    await done(update(block.id, { end: "2027-05-03T11:00" }));
    expect((await stored(block.id))[1]).toBe("2027-05-03T09:00:00.000Z");
    await done(update(block.id, { minutes: 15 }));
    expect((await stored(block.id))[1]).toBe("2027-05-03T07:15:00.000Z");
    await done(
      update(block.id, { start: "2027-05-03T09:00", minutes: 30, timeZone: "Asia/Tokyo" }),
    );
    expect(await stored(block.id)).toEqual([
      "2027-05-03T00:00:00.000Z",
      "2027-05-03T00:30:00.000Z",
    ]);
  });

  it("works on a completed task", async () => {
    const { id } = await task();
    const block = (await plan(id)).value;
    await done(tasks.completeTask("ui", id, {}, db()));
    await done(update(block.id, { minutes: 15 }));
    await done(remove(block.id));
  });

  it("answers with every other outcome and writes nothing", async () => {
    const { id } = await task();
    const block = (await plan(id)).value;
    const rows = await auditCount();
    expect(await update(block.id, {})).toMatchObject({ status: "ok", changeId: null });
    expect(await update(block.id, { start: "2027-05-03T09:00" })).toMatchObject({
      status: "ok",
      changeId: null,
    });
    expect(await update(block.id, { minutes: 5, expectedVersion: 9 })).toMatchObject({
      status: "conflict",
      current: { version: 1 },
    });
    expect(await remove(block.id, { expectedVersion: 9 })).toMatchObject({ status: "conflict" });
    expect(await update(block.id, { end: "2027-05-03T08:00" })).toMatchObject({
      reason: "end_before_start",
    });
    expect(await update(block.id, { end: "2027-05-05T08:00" })).toMatchObject({
      reason: "block_too_long",
    });
    expect(await update(block.id, { minutes: 5, end: "2027-05-03T10:00" })).toMatchObject({
      reason: "invalid_input",
    });
    expect(await update("x", { minutes: 5 })).toMatchObject({ status: "invalid" });
    expect(await update(unknownId, { minutes: 5 })).toEqual({ status: "not_found" });
    expect(await remove(unknownId)).toEqual({ status: "not_found" });
    expect(await auditCount()).toBe(rows);
  });
});

describe("undo of blocks", () => {
  it("takes back a creation, and redoes it with the same ID", async () => {
    const { id } = await task();
    const made = await plan(id);
    const back = await undone(made.changeId);
    expect(await get(made.value.id)).toBeUndefined();
    await undone(back.changeId);
    expect(await stored(made.value.id)).toEqual(times(made.value));
  });

  it("brings a removed block back, and removes it again", async () => {
    const { id } = await task();
    const made = await plan(id);
    const gone = await done(remove(made.value.id));
    expect(await get(made.value.id)).toBeUndefined();
    const back = await undone(gone.changeId);
    expect(await get(made.value.id)).toMatchObject({ taskId: id, version: 2 });
    await undone(back.changeId);
    expect(await get(made.value.id)).toBeUndefined();
  });

  it("takes back a change and redoes it", async () => {
    const { id } = await task();
    const block = (await plan(id)).value;
    const moved = await done(update(block.id, { start: "2027-05-04T10:00" }));
    const back = await undone(moved.changeId);
    expect(await stored(block.id)).toEqual(times(block));
    await undone(back.changeId);
    expect((await stored(block.id))[0]).toBe("2027-05-04T08:00:00.000Z");
  });

  it("names the fields that changed since", async () => {
    const { id } = await task({ title: "Write" });
    const made = await plan(id);
    const moved = await done(update(made.value.id, { start: "2027-05-04T10:00" }));
    await done(update(made.value.id, { start: "2027-05-05T10:00" }));
    for (const changeId of [made.changeId, moved.changeId]) {
      expect(await undo(changeId)).toMatchObject({
        status: "conflict",
        conflicts: [{ kind: "time_block", title: "Write" }],
      });
    }
  });

  it("refuses to change a block that was removed since", async () => {
    const { id } = await task();
    const made = await plan(id);
    const moved = await done(update(made.value.id, { minutes: 5 }));
    await done(remove(made.value.id));
    for (const changeId of [made.changeId, moved.changeId]) {
      expect(await undo(changeId)).toMatchObject({ status: "refused", reason: "block_removed" });
    }
  });

  it("refuses times that would not fit any more", async () => {
    const { id } = await task();
    const block = (await plan(id)).value;
    // Changes the end only, then the start only.
    const later = await done(update(block.id, { end: "2027-05-03T23:00" }));
    await done(update(block.id, { start: "2027-05-03T12:00", end: "2027-05-03T23:00" }));
    expect(await undo(later.changeId)).toMatchObject({
      status: "refused",
      reason: "block_times_do_not_fit",
    });
  });

  it("refuses everything while the task is in the trash", async () => {
    const { id } = await task();
    const made = await plan(id);
    const other = await plan(id);
    const moved = await done(update(other.value.id, { minutes: 5 }));
    const second = await plan(id);
    const gone = await done(remove(second.value.id));
    await trashTask(id);
    const rows = await auditCount();
    for (const changeId of [made.changeId, moved.changeId, gone.changeId]) {
      expect(await undo(changeId)).toMatchObject({ status: "refused", reason: "task_in_trash" });
    }
    expect(await auditCount()).toBe(rows);
    await restoreTask(id);
    await undone(gone.changeId);
  });
});

describe("the trash", () => {
  it("hides the blocks of a trashed task and brings them back unchanged", async () => {
    const parent = await task();
    const child = await task({ parentId: parent.id });
    const block = (await plan(child.id)).value;
    const trashed = await trashTask(parent.id);
    expect(await listed()).toEqual([]);
    expect(await update(block.id, { minutes: 5 })).toEqual({ status: "not_found" });
    expect(await remove(block.id)).toEqual({ status: "not_found" });
    expect(await create({ id: block.id, taskId: child.id, start: "2027-05-03T09:00", minutes: 5 }))
      .toEqual({ status: "not_found" });
    expect(value(await blocks.plannedTimes("ui", { taskIds: [child.id] }, db()))).toEqual({});
    await undone(trashed.changeId);
    expect(await listed()).toMatchObject([{ id: block.id, version: 1 }]);
  });

  it("hides and restores them with their project", async () => {
    const home = await project();
    const { id } = await task({ projectId: home.id });
    const block = (await plan(id)).value;
    await done(projects.trashProject("ui", home.id, {}, db()));
    expect(await listed()).toEqual([]);
    await done(projects.restoreProject("ui", home.id, {}, db()));
    expect(await listedIds()).toEqual([block.id]);
  });

  it.each(["task", "project", "everything"] as const)(
    "leaves no content of the blocks when the %s is deleted for good",
    async (how) => {
      const home = await project();
      const parent = await task({ projectId: home.id });
      const child = await task({ parentId: parent.id });
      const made = await plan(parent.id);
      await plan(child.id);
      // Removed before: only the history still knows it.
      const removed = await plan(child.id);
      const gone = await done(remove(removed.value.id));
      const kept = await plan((await task()).id);

      if (how === "project") {
        await done(projects.trashProject("ui", home.id, {}, db()));
        await deleteForGood("project", home.id);
      } else {
        await trashTask(parent.id);
        if (how === "task") await deleteForGood("task", parent.id);
        else await h.emptyTrash();
      }

      expect((await query("select id from time_blocks")).map((row) => row)).toEqual([
        { id: kept.value.id },
      ]);
      // Only the row of the block that stays.
      expect(await blockContent()).toHaveLength(1);
      for (const changeId of [made.changeId, gone.changeId]) {
        expect(await undo(changeId)).toMatchObject({ reason: "deleted_for_good" });
      }
      expect((await entry(gone.changeId)).items[0]).toMatchObject({ title: null, purged: true });
      const input = { id: removed.value.id, taskId: kept.value.taskId };
      expect(await create({ ...input, start: "2027-05-03T09:00", minutes: 5 })).toEqual({
        status: "not_found",
      });
    },
  );
});

describe("repetition and completion", () => {
  it("keeps the blocks of the completed task and starts the next without", async () => {
    const { id } = await task({ recurrenceRule: "FREQ=DAILY", dueDate: "2027-05-03" });
    const block = (await plan(id)).value;
    const completed = await done(tasks.completeTask("ui", id, {}, db()));
    expect(await listed()).toMatchObject([{ id: block.id, completed: true }]);
    expect(await query("select 1 from time_blocks")).toHaveLength(1);
    expect((await unplanned()).tasks).toHaveLength(1);
    await undone(completed.changeId);
    expect((await getTask(id)).status).toBe("open");
    expect(await listed()).toMatchObject([{ id: block.id, completed: false }]);
  });
});

describe("listBlocks", () => {
  it("gives the blocks that touch the days, with their task", async () => {
    const home = await project({ name: "Home" });
    const parent = await task({ title: "Plan", projectId: home.id, priority: "high" });
    const child = await task({ title: "Step", parentId: parent.id });
    const night = (await plan(parent.id, { start: "2027-05-02T23:30" })).value;
    const later = (await plan(child.id)).value;
    // Ends at midnight, so it belongs to the day before only.
    await plan(child.id, { start: "2027-05-02T23:00" });

    expect(await listed("2027-05-03", "2027-05-03")).toMatchObject([
      {
        id: night.id,
        title: "Plan",
        completed: false,
        priority: "high",
        parentId: null,
        projectName: "Home",
        projectColor: home.color,
        taskVersion: parent.version,
      },
      { id: later.id, title: "Step", parentId: parent.id },
    ]);
    // Another zone has other days.
    expect(await listed("2027-05-03", "2027-05-03", "Asia/Tokyo")).toHaveLength(3);
    expect(await listed("2027-05-04", "2027-05-04")).toEqual([]);
  });

  it("leaves out archived projects", async () => {
    const home = await project();
    await plan((await task({ projectId: home.id })).id);
    await done(projects.archiveProject("ui", home.id, {}, db()));
    expect(await listed()).toEqual([]);
    expect(await unplanned()).toEqual({ tasks: [], total: 0 });
  });

  it("takes at most 100 days", async () => {
    const list = (to: string) => blocks.listBlocks("ui", { from: "2027-01-01", to }, db());
    expect(await list("2027-04-10")).toMatchObject({ status: "ok" });
    expect(await list("2027-04-11")).toMatchObject({ status: "invalid" });
    expect(await list("2026-12-31")).toMatchObject({ status: "invalid" });
  });
});

describe("listUnplanned", () => {
  it("lists open top-level tasks without a block that is still to come", async () => {
    const parent = await task({ title: "Parent" });
    const child = await task({ title: "Child", parentId: parent.id });
    await plan(child.id);
    const { id } = await task({ title: "Other", estimateMinutes: 45 });
    expect(await unplannedTitles()).toEqual(["Parent", "Other"]);

    const made = await plan(id);
    expect(await unplannedTitles()).toEqual(["Parent"]);
    // While it runs it counts, afterwards not.
    expect(await unplannedTitles(new Date("2027-05-03T07:59:00Z"))).toEqual(["Parent"]);
    expect(await unplannedTitles(new Date("2027-05-03T08:00:00Z"))).toEqual(["Parent", "Other"]);

    await done(remove(made.value.id));
    expect((await unplanned()).tasks[1]).toMatchObject({ title: "Other", estimateMinutes: 45 });
    await done(tasks.completeTask("ui", id, {}, db()));
    expect(await unplannedTitles()).toEqual(["Parent"]);
    await trashTask(parent.id);
    expect(await unplanned()).toEqual({ tasks: [], total: 0 });
  });

  it("orders by due date, priority and place, and counts beyond the limit", async () => {
    await task({ title: "No date" });
    await task({ title: "Important", priority: "high" });
    await task({ title: "Later", dueDate: "2027-06-01" });
    await task({ title: "Soon, low", dueDate: "2027-05-05" });
    await task({ title: "Soon, high", dueDate: "2027-05-05", priority: "high" });
    expect(await unplannedTitles()).toEqual([
      "Soon, high",
      "Soon, low",
      "Later",
      "Important",
      "No date",
    ]);
    await query(
      `insert into tasks (title, position)
       select 'Many', 100 + n from generate_series(1, 200) n`,
    );
    const all = await unplanned();
    expect([all.tasks.length, all.total]).toEqual([200, 205]);
  });
});

describe("plannedTimes", () => {
  it("gives the next block to come, else the last past one", async () => {
    const { id } = await task();
    const none = await task();
    const first = (await plan(id, { start: "2027-05-03T09:00" })).value;
    const second = (await plan(id, { start: "2027-05-10T09:00" })).value;
    await plan(id, { start: "2027-05-20T09:00" });
    const at = async (now: string) =>
      value(
        await blocks.plannedTimes(
          "ui",
          { taskIds: [id, none.id], now: new Date(now) },
          db(),
        ),
      );
    expect(await at("2027-05-01T00:00:00Z")).toEqual({
      [id]: {
        blockId: first.id,
        startsAt: first.startsAt,
        endsAt: first.endsAt,
        version: 1,
        more: 2,
      },
    });
    expect((await at("2027-05-04T00:00:00Z"))[id]!.blockId).toBe(second.id);
    expect((await at("2027-06-01T00:00:00Z"))[id]).toMatchObject({
      startsAt: new Date("2027-05-20T07:00:00Z"),
      more: 0,
    });
  });
});

describe("the history", () => {
  it("names the task and keeps only the times", async () => {
    const { id } = await task({ title: "Write" });
    const made = await plan(id);
    const [item] = (await entry(made.changeId)).items;
    expect(item).toMatchObject({ kind: "time_block", action: "create", title: "Write" });
    expect(item!.fields.map((field) => field.field).sort()).toEqual(["endsAt", "startsAt"]);
    const rows = await query<{ after: object }>(
      "select after from audit_log where entity_type = 'time_block'",
    );
    expect(Object.keys(rows[0]!.after).sort()).toEqual(
      ["createdAt", "endsAt", "id", "startsAt", "taskId", "updatedAt", "version"],
    );
    const filtered = await history({ item: { kind: "time_block", id: made.value.id } });
    expect(filtered.entries).toHaveLength(1);
  });
});

describe("createTaskWithBlock", () => {
  const taskId = "0198a000-0000-7000-8000-0000000000a1";
  const blockId = "0198a000-0000-7000-8000-0000000000b1";
  const input = (more: { task?: object; block?: object } = {}) => ({
    task: { id: taskId, title: "Plan", ...more.task },
    block: { id: blockId, start: "2027-05-03T09:00", minutes: 45, ...more.block },
  });
  const make = (more: Parameters<typeof input>[0] = {}) =>
    blocks.createTaskWithBlock("ui", input(more), db());
  const nothing = async () => {
    expect(await get(blockId)).toBeUndefined();
    expect(await loadItem(db(), "task", taskId)).toBeUndefined();
    expect(await auditCount()).toBe(0);
  };

  it("creates both in one change, without a due date", async () => {
    const made = await make({ task: { notes: "n" } });
    expect(made).toMatchObject({ status: "ok", value: { id: blockId, taskId } });
    expect(await getTask(taskId)).toMatchObject({ title: "Plan", notes: "n", dueDate: null });
    expect(await stored(blockId)).toEqual(["2027-05-03T07:00:00.000Z", "2027-05-03T07:45:00.000Z"]);
    const rows = await query<{ change_id: string }>("select distinct change_id from audit_log");
    expect(rows).toEqual([{ change_id: made.status === "ok" && made.changeId }]);
    expect((await history()).entries).toHaveLength(1);
  });

  it("takes back both with one undo, and brings both back", async () => {
    const made = await done(make());
    const changeId = (await history()).entries[0]!.changeId;
    const reverted = await undone(changeId);
    expect(await get(blockId)).toBeUndefined();
    expect((await loadItem(db(), "task", taskId))?.deletedAt).toBeInstanceOf(Date);
    // The same request again brings nothing back.
    expect(await make()).toEqual({ status: "not_found" });
    expect(await get(blockId)).toBeUndefined();

    await undone((await history()).entries[0]!.changeId);
    expect(reverted).toBeDefined();
    expect(made).toBeDefined();
    expect(await get(blockId)).toMatchObject({ taskId });
    expect((await getTask(taskId))?.deletedAt).toBeNull();
  });

  it("creates nothing twice, and nothing that was removed since", async () => {
    await done(make());
    const count = await auditCount();
    expect(await make()).toMatchObject({ status: "ok", changeId: null });
    expect(await auditCount()).toBe(count);

    await done(remove(blockId));
    expect(await make()).toEqual({ status: "not_found" });
    expect(await listedIds()).toEqual([]);

    await trashTask(taskId);
    await h.emptyTrash();
    expect(await make()).toEqual({ status: "not_found" });
    expect(await loadItem(db(), "task", taskId)).toBeUndefined();
  });

  it("creates neither on input that one of them refuses", async () => {
    expect(await make({ task: { projectId: unknownId } })).toMatchObject({
      reason: "project_not_found",
    });
    expect(await make({ task: { title: " " } })).toMatchObject({ status: "invalid" });
    expect(await make({ block: { minutes: 1441 } })).toMatchObject({ status: "invalid" });
    expect(await make({ block: { id: undefined } })).toMatchObject({ status: "invalid" });
    expect(await make({ task: { id: undefined } })).toMatchObject({ status: "invalid" });
    expect(await make({ task: { parentId: unknownId } })).toMatchObject({ status: "invalid" });
    expect(await make({ block: { id: "nope" } })).toMatchObject({ status: "invalid" });
    await nothing();
  });

  it("does not take the ID of the block of another task", async () => {
    const other = await task({ title: "Other" });
    await plan(other.id, { id: blockId });
    expect(await make()).toMatchObject({ status: "invalid", fields: ["id"] });
    expect(await loadItem(db(), "task", taskId)).toBeUndefined();
  });

  it("lasts as long as it says over a clock change", async () => {
    await done(make({ block: { start: "2027-03-28T01:30", minutes: 60 } }));
    expect(await stored(blockId)).toEqual(["2027-03-28T00:30:00.000Z", "2027-03-28T01:30:00.000Z"]);
  });
});
