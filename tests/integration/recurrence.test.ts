// Repeating tasks: the next occurrence, and what reopening does with it.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as projects from "@/server/services/projects";
import { previewDates } from "@/server/services/recurrence-preview";
import * as tags from "@/server/services/tags";
import { runChange } from "@/server/services/change";
import * as tasks from "@/server/services/tasks";
import type { CompletionResult } from "@/server/services/tasks";
import * as trashService from "@/server/services/trash";

import { openServiceDatabase, value } from "./support/services";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;
const query = async (text: string) => (await database.pool.query(text)).rows;

beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await query("delete from users");
  // Only the date is faked, so that the database driver keeps its timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-01T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const task = async (input: object = {}) =>
  value(await tasks.createTask("ui", { title: "Water the plants", ...input }, db()));
/** A task that is due today and repeats every week: 1 March 2027 is a Monday. */
const weekly = (input: object = {}) =>
  task({ dueDate: "2027-03-01", recurrenceRule: "FREQ=WEEKLY", ...input });
const get = async (id: string) => value(await tasks.getTask("ui", id, db()));
const update = async (id: string, input: object) => tasks.updateTask("ui", id, input, db());
const complete = async (id: string) => tasks.completeTask("ui", id, {}, db());
const reopen = async (id: string) => tasks.reopenTask("ui", id, {}, db());
const trash = async (id: string) => value(await tasks.trashTask("ui", id, {}, db()));
const restore = async (id: string) => value(await tasks.restoreTask("ui", id, {}, db()));
const open = async () =>
  value(await tasks.listTasks("ui", { projectId: null }, db())).filter(
    (item) => item.status === "open",
  );
const count = async () => Number((await query("select count(*) from tasks"))[0].count);

/** Completes the task and returns the next occurrence, which must be new. */
async function repeat(id: string) {
  const result = await complete(id);
  expect(result).toMatchObject({ status: "ok", nextOccurrence: { outcome: "created" } });
  return get((result as { nextOccurrence: { id: string } }).nextOccurrence.id);
}

/** Every task, also in the trash, as the database has it. */
const row = async (id: string) =>
  (
    await query(
      `select title, status, deleted_at is not null as trashed, trashed_with, parent_id,
         due_date::text as due_date, previous_id from tasks where id = '${id}'`,
    )
  )[0];

const setTimeZone = (zone: string) =>
  query(
    `insert into users (username, password_hash, timezone) values ('demo', 'placeholder', '${zone}')`,
  );

describe("the rule of a task", () => {
  it("is stored in one form, with the due date as its start", async () => {
    const created = await weekly({ recurrenceRule: "byday=we,mo;freq=weekly;interval=1" });

    expect(created).toMatchObject({
      recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,WE",
      recurrenceStart: "2027-03-01",
      previousId: null,
    });
  });

  it("keeps its start until the rule changes", async () => {
    const created = await weekly();

    const postponed = await update(created.id, { dueDate: "2027-03-04" });
    expect(value(postponed)).toMatchObject({ recurrenceStart: "2027-03-01" });
    const same = await update(created.id, { recurrenceRule: "freq=weekly", title: "Renamed" });
    expect(value(same)).toMatchObject({ recurrenceStart: "2027-03-01" });
    const changed = await update(created.id, { recurrenceRule: "FREQ=DAILY" });
    expect(value(changed)).toMatchObject({ recurrenceStart: "2027-03-04" });
    const removed = await update(created.id, { recurrenceRule: null });
    expect(value(removed)).toMatchObject({ recurrenceRule: null, recurrenceStart: null });
  });

  it("goes with the due date", async () => {
    const created = await weekly({ dueTime: "08:00" });

    const cleared = await update(created.id, { dueDate: null });

    expect(value(cleared)).toMatchObject({
      dueTime: null,
      recurrenceRule: null,
      recurrenceStart: null,
    });
  });

  it("needs a due date and a task without parent", async () => {
    const parent = await task();
    const child = await task({ parentId: parent.id, dueDate: "2027-03-01" });
    const plain = await task();
    const invalid = (reason: string) => ({ status: "invalid", reason });
    const rule = { recurrenceRule: "FREQ=DAILY" };
    const due = { ...rule, dueDate: "2027-03-01" };
    const create = (input: object) => tasks.createTask("ui", { title: "New", ...input }, db());

    expect(await create(rule)).toEqual(invalid("recurrence_without_date"));
    expect(await create({ ...due, parentId: parent.id })).toEqual(invalid("recurrence_on_subtask"));
    expect(await update(plain.id, rule)).toEqual(invalid("recurrence_without_date"));
    expect(await update(child.id, rule)).toEqual(invalid("recurrence_on_subtask"));
    expect(await update((await weekly()).id, { ...rule, dueDate: null })).toEqual(
      invalid("recurrence_without_date"),
    );
    expect(await create({ ...due, recurrenceRule: "FREQ=DAILY;UNTIL=20270228" })).toEqual(
      invalid("recurrence_ends_before_start"),
    );
    expect(await create({ ...due, recurrenceRule: "FREQ=HOURLY" })).toEqual({
      status: "invalid",
      reason: "invalid_input",
      fields: ["recurrenceRule"],
      problem: "frequency",
    });
    expect(await update(plain.id, { recurrenceRule: "FREQ=DAILY;BYSETPOS=1" })).toMatchObject({
      problem: "unsupported_part",
    });
  });

  it("keeps a repeating task from becoming a subtask", async () => {
    const parent = await task();
    const repeating = await weekly();
    const move = () => tasks.moveTask("ui", repeating.id, { parentId: parent.id }, db());

    expect(await move()).toEqual({ status: "invalid", reason: "recurring_task_to_subtask" });
    // Also a completed one, which keeps its rule.
    await complete(repeating.id);
    expect(await move()).toMatchObject({ reason: "recurring_task_to_subtask" });
  });
});

describe("completing a repeating task", () => {
  it("creates the next occurrence in the same action", async () => {
    const home = value(await projects.createProject("ui", { name: "Home" }, db()));
    const label = value(await tags.createTag("ui", { name: "plants" }, db()));
    const first = await weekly({
      notes: "Balcony too",
      priority: "high",
      dueTime: "08:00",
      estimateMinutes: 15,
      projectId: home.id,
      tagIds: [label.id],
    });

    const result = await complete(first.id);
    const { nextOccurrence, changeId } = result as Extract<typeof result, { status: "ok" }>;
    const next = await get(nextOccurrence!.id);

    expect(next).toMatchObject({
      title: "Water the plants",
      notes: "Balcony too",
      status: "open",
      completedAt: null,
      priority: "high",
      dueDate: "2027-03-08",
      dueTime: "08:00:00",
      estimateMinutes: 15,
      projectId: home.id,
      tagIds: [label.id],
      recurrenceRule: "FREQ=WEEKLY",
      recurrenceStart: "2027-03-01",
      previousId: first.id,
      position: first.position,
      version: 1,
    });
    expect((await get(first.id)).recurrenceRule).toBe("FREQ=WEEKLY");
    expect(
      await query(`select entity_id, action from audit_log where change_id = '${changeId}'`),
    ).toEqual([
      { entity_id: first.id, action: "complete" },
      { entity_id: next.id, action: "create" },
    ]);
  });

  it("copies the subtasks as open ones and moves their dates", async () => {
    const label = value(await tags.createTag("ui", { name: "plants" }, db()));
    const first = await weekly();
    await task({ title: "a", parentId: first.id, dueDate: "2027-02-27", tagIds: [label.id] });
    const second = await task({ title: "b", parentId: first.id, dueTime: null });
    const gone = await task({ title: "c", parentId: first.id });
    await trash(gone.id);
    await complete(second.id);

    const next = await repeat(first.id);
    const copies = value(await tasks.listTasks("ui", { parentId: next.id }, db()));

    expect(copies).toMatchObject([
      { title: "a", status: "open", dueDate: "2027-03-06", tagIds: [label.id] },
      { title: "b", status: "open", dueDate: null },
    ]);
  });

  it("keeps the place in the list", async () => {
    await task({ title: "before" });
    const first = await weekly({ title: "repeating" });
    await task({ title: "after" });

    await repeat(first.id);

    expect((await open()).map((item) => item.title)).toEqual(["before", "repeating", "after"]);
  });

  it("can place a task between the two, which share a position", async () => {
    const first = await weekly({ title: "first" });
    const next = await repeat(first.id);
    await task({ title: "later" });
    const moved = await task({ title: "moved" });

    value(await tasks.moveTask("ui", moved.id, { after: first.id }, db()));

    const all = value(await tasks.listTasks("ui", { projectId: null }, db()));
    expect(all.map((item) => item.title)).toEqual(["first", "moved", next.title, "later"]);
    expect(new Set(all.map((item) => item.position)).size).toBe(4);
  });

  it.each([
    ["postponed", "2027-03-04", "2027-03-01T12:00:00Z", "2027-03-08"],
    ["early", "2027-03-01", "2027-02-20T12:00:00Z", "2027-03-08"],
    ["long overdue", "2027-03-01", "2027-06-16T12:00:00Z", "2027-06-21"],
  ])("follows the rule when %s", async (_, dueDate, now, expected) => {
    const first = await weekly();
    await update(first.id, { dueDate });
    vi.setSystemTime(new Date(now));

    expect((await repeat(first.id)).dueDate).toBe(expected);
  });

  // Both at 10:30 UTC on 1 March.
  it.each([
    ["Pacific/Kiritimati", "2027-03-02"],
    ["Pacific/Pago_Pago", "2027-02-28"],
    ["Europe/Berlin", "2027-03-01"],
  ])("takes today in the time zone %s of the user", async (zone, today) => {
    await setTimeZone(zone);
    vi.setSystemTime(new Date("2027-03-01T10:30:00Z"));
    const first = await task({ dueDate: "2027-01-01", recurrenceRule: "FREQ=DAILY" });

    expect((await repeat(first.id)).dueDate).toBe(today);
  });

  it("keeps the due time across a daylight saving change", async () => {
    await setTimeZone("Europe/Berlin");
    // 28 March 2027 has no 02:30 in Berlin.
    vi.setSystemTime(new Date("2027-03-27T12:00:00Z"));
    const first = await task({
      dueDate: "2027-03-27",
      dueTime: "02:30",
      recurrenceRule: "FREQ=DAILY",
    });

    const second = await repeat(first.id);
    const third = await repeat(second.id);

    expect([second, third].map((item) => [item.dueDate, item.dueTime])).toEqual([
      ["2027-03-28", "02:30:00"],
      ["2027-03-29", "02:30:00"],
    ]);
  });

  it("stops after the last date", async () => {
    const first = await weekly({ recurrenceRule: "FREQ=WEEKLY;COUNT=2" });
    const second = await repeat(first.id);
    const before = await count();

    const result = await complete(second.id);

    expect(result).toMatchObject({ status: "ok" });
    expect(result).not.toHaveProperty("nextOccurrence");
    expect(await count()).toBe(before);
  });

  it("changes only this and the following occurrences when one is edited", async () => {
    const first = await weekly();
    const second = await repeat(first.id);
    await update(second.id, { title: "Water the herbs", recurrenceRule: "FREQ=DAILY" });

    const third = await repeat(second.id);

    expect(third).toMatchObject({ title: "Water the herbs", dueDate: "2027-03-09" });
    expect(await get(first.id)).toMatchObject({
      title: "Water the plants",
      recurrenceRule: "FREQ=WEEKLY",
    });
  });

  it("creates one next occurrence, also twice and in parallel", async () => {
    for (let round = 0; round < 5; round++) {
      await database.clear();
      const first = await weekly();
      await task({ parentId: first.id });

      const results = await Promise.all([
        complete(first.id),
        complete(first.id),
        complete(first.id),
      ]);

      expect(results.map((result) => result.status)).toEqual(["ok", "ok", "ok"]);
      // One creates it, the repeated ones find it.
      expect(
        results.map((result) => (result as CompletionResult).nextOccurrence?.outcome).sort(),
      ).toEqual(["created", "kept", "kept"]);
      expect(await count()).toBe(4);
    }
    const [done] = await query(
      "select id from tasks where status = 'completed' and parent_id is null",
    );
    expect(await complete(done.id)).toMatchObject({ changeId: null });
    expect(await count()).toBe(4);
  });
});

describe("reopening a completed occurrence", () => {
  /** A completed occurrence with a subtask and its next one. */
  async function completed() {
    const label = value(await tags.createTag("ui", { name: "plants" }, db()));
    const first = await weekly({ tagIds: [label.id] });
    const child = await task({ title: "Fill the can", parentId: first.id });
    const next = await repeat(first.id);
    const [copy] = value(await tasks.listTasks("ui", { parentId: next.id }, db()));
    return { label, first, child, next, copy: copy! };
  }
  const trashed = (nextOccurrence: string) => ({
    status: "ok",
    nextOccurrence: { id: nextOccurrence, outcome: "trashed" },
  });
  const kept = (nextOccurrence: string) => ({
    status: "ok",
    nextOccurrence: { id: nextOccurrence, outcome: "kept" },
  });

  it("moves an unchanged next occurrence to the trash, marked", async () => {
    const { first, next, copy } = await completed();

    expect(await reopen(first.id)).toMatchObject(trashed(next.id));

    expect(await row(next.id)).toMatchObject({ trashed: true, trashed_with: first.id });
    expect(await row(copy.id)).toMatchObject({ trashed: true, trashed_with: next.id });
  });

  it("does so when a subtask reopens it", async () => {
    const { child, next } = await completed();

    expect(await reopen(child.id)).toMatchObject(trashed(next.id));
  });

  it("does so when a new subtask reopens it", async () => {
    const { first, next } = await completed();

    await task({ parentId: first.id });

    expect(await row(next.id)).toMatchObject({ trashed: true, trashed_with: first.id });
  });

  type Done = Awaited<ReturnType<typeof completed>>;
  it.each<[string, (done: Done) => Promise<unknown>]>([
    ["a new title", ({ next }) => update(next.id, { title: "Other" })],
    ["a new due date", ({ next }) => update(next.id, { dueDate: "2027-03-09" })],
    ["another rule", ({ next }) => update(next.id, { recurrenceRule: "FREQ=DAILY" })],
    ["no tags", ({ next }) => tags.assignTags("ui", next.id, { tagIds: [] }, db())],
    [
      "another project",
      async ({ next }) => {
        const home = value(await projects.createProject("ui", { name: "Home" }, db()));
        return tasks.moveTask("ui", next.id, { projectId: home.id }, db());
      },
    ],
    ["a completion", ({ next }) => complete(next.id)],
    ["a new subtask", ({ next }) => task({ parentId: next.id })],
    ["an edited subtask", ({ copy }) => update(copy.id, { title: "Other" })],
    ["a completed subtask", ({ copy }) => complete(copy.id)],
    ["a deleted subtask", ({ copy }) => trash(copy.id)],
  ])("keeps a next occurrence with %s", async (_, change) => {
    const done = await completed();
    await change(done);
    const before = await row(done.next.id);

    expect(await reopen(done.first.id)).toMatchObject(kept(done.next.id));
    expect(await row(done.next.id)).toEqual(before);
    // Completing again leaves it as it is, and creates no second one.
    const total = await count();
    expect(await complete(done.first.id)).toMatchObject(kept(done.next.id));
    expect(await row(done.next.id)).toEqual(before);
    expect(await count()).toBe(total);
  });

  it.each<[string, (done: Done) => Promise<unknown>]>([
    [
      "sorting",
      async ({ next }) => {
        await task();
        return tasks.moveTask("ui", next.id, { after: null }, db());
      },
    ],
    [
      "an edit that was taken back",
      async ({ next }) => {
        await update(next.id, { title: "Other" });
        return update(next.id, { title: next.title });
      },
    ],
    ["a tag that was deleted everywhere", ({ label }) => tags.deleteTag("ui", label.id, {}, db())],
    ["a new tag name", ({ label }) => tags.renameTag("ui", label.id, { name: "new" }, db())],
    [
      "a subtask that was added and deleted",
      async ({ next }) => {
        const added = await task({ parentId: next.id });
        return trash(added.id);
      },
    ],
  ])("counts %s as unchanged", async (_, change) => {
    const done = await completed();
    await change(done);

    expect(await reopen(done.first.id)).toMatchObject(trashed(done.next.id));
  });

  it("brings the same occurrence back with values calculated anew", async () => {
    const { first, next, copy } = await completed();
    await reopen(first.id);
    await update(first.id, { title: "Water the herbs", recurrenceRule: "FREQ=DAILY" });
    await task({ title: "Cut them", parentId: first.id });
    const total = await count();

    expect(await complete(first.id)).toMatchObject({
      nextOccurrence: { id: next.id, outcome: "restored" },
    });

    expect(await get(next.id)).toMatchObject({
      title: "Water the herbs",
      status: "open",
      dueDate: "2027-03-02",
      recurrenceRule: "FREQ=DAILY",
    });
    const copies = value(await tasks.listTasks("ui", { parentId: next.id }, db()));
    expect(copies.map((item) => [item.title, item.status])).toEqual([
      ["Fill the can", "open"],
      ["Cut them", "open"],
    ]);
    expect(copies[0]!.id).toBe(copy.id);
    expect(await count()).toBe(total + 1);
    // And it counts as unchanged again.
    expect(await reopen(first.id)).toMatchObject(trashed(next.id));
  });

  it("does not bring back a subtask copy whose source is gone", async () => {
    const { first, child, next, copy } = await completed();
    await reopen(first.id);
    await trash(child.id);
    await complete(first.id);

    await trash(next.id);
    await restore(next.id);

    expect(await row(copy.id)).toMatchObject({ trashed: true, trashed_with: null });
  });

  it("leaves it in the trash when there is no next date any more", async () => {
    const { first, next } = await completed();
    await reopen(first.id);
    await update(first.id, { recurrenceRule: null });

    expect(await complete(first.id)).not.toHaveProperty("nextOccurrence");

    expect(await row(next.id)).toMatchObject({ trashed: true, trashed_with: first.id });
  });

  it("does not bring back an occurrence that the user deleted", async () => {
    const { first, next } = await completed();
    await trash(next.id);
    const total = await count();

    for (const action of [reopen, complete]) {
      expect(await action(first.id)).not.toHaveProperty("nextOccurrence");
    }
    expect(await row(next.id)).toMatchObject({ trashed: true, trashed_with: null });
    expect(await count()).toBe(total);
  });

  it("keeps an occurrence that the user restored from the trash", async () => {
    const { first, next, copy } = await completed();
    await reopen(first.id);
    await restore(next.id);
    expect(await row(copy.id)).toMatchObject({ trashed: false });

    expect(await complete(first.id)).toMatchObject(kept(next.id));
    // Still unchanged since it was created.
    expect(await reopen(first.id)).toMatchObject(trashed(next.id));
  });

  it("trashes an occurrence that was completed and reopened again", async () => {
    const first = await weekly();
    const next = await repeat(first.id);
    await repeat(next.id);
    await reopen(next.id);

    // Unchanged again, and its successor is in the trash.
    expect(await reopen(first.id)).toMatchObject(trashed(next.id));
  });

  it("keeps an occurrence whose successor was kept", async () => {
    const { first, next } = await completed();
    const third = await repeat(next.id);
    await update(third.id, { title: "Other" });
    await reopen(next.id);

    expect(await reopen(first.id)).toMatchObject(kept(next.id));
  });
});

describe("the trash", () => {
  it("restores a repeating task with its rule, and it goes on", async () => {
    const first = await weekly();
    await trash(first.id);

    expect(await complete(first.id)).toEqual({ status: "not_found" });
    expect(await restore(first.id)).toMatchObject({ recurrenceRule: "FREQ=WEEKLY" });

    expect((await repeat(first.id)).dueDate).toBe("2027-03-08");
  });

  it("takes repeating tasks along with their project and brings them back", async () => {
    const home = value(await projects.createProject("ui", { name: "Home" }, db()));
    const first = await weekly({ projectId: home.id });
    const next = await repeat(first.id);
    value(await projects.trashProject("ui", home.id, {}, db()));

    expect(await row(next.id)).toMatchObject({ trashed: true, trashed_with: home.id });
    value(await projects.restoreProject("ui", home.id, {}, db()));

    expect(await get(next.id)).toMatchObject({ recurrenceRule: "FREQ=WEEKLY" });
    expect(await reopen(first.id)).toMatchObject({ nextOccurrence: { outcome: "trashed" } });
  });

  it("does not restore a withdrawn occurrence with its project", async () => {
    const home = value(await projects.createProject("ui", { name: "Home" }, db()));
    const first = await weekly({ projectId: home.id });
    const next = await repeat(first.id);
    await reopen(first.id);
    value(await projects.trashProject("ui", home.id, {}, db()));
    value(await projects.restoreProject("ui", home.id, {}, db()));

    expect(await row(next.id)).toMatchObject({ trashed: true, trashed_with: first.id });
    expect(await complete(first.id)).toMatchObject({ nextOccurrence: { outcome: "restored" } });
  });
});

describe("a repeated request", () => {
  it("writes nothing and tells what is known", async () => {
    const first = await weekly();
    const child = await task({ parentId: first.id });
    const next = await repeat(first.id);
    const total = await count();
    const known = (outcome: string) => ({
      status: "ok",
      changeId: null,
      nextOccurrence: { id: next.id, outcome },
    });

    // Also with the version from before the first request.
    expect(
      await tasks.completeTask("ui", first.id, { expectedVersion: first.version }, db()),
    ).toMatchObject(known("kept"));
    value(await reopen(first.id));
    expect(await reopen(first.id)).toMatchObject(known("trashed"));
    // The subtask is open again only after its own request.
    value(await complete(first.id));
    value(await reopen(child.id));
    expect(await reopen(child.id)).toMatchObject(known("trashed"));
    expect(await count()).toBe(total);
  });

  it("tells nothing about an occurrence that the user deleted", async () => {
    const first = await weekly();
    const next = await repeat(first.id);
    await trash(next.id);

    expect(await complete(first.id)).not.toHaveProperty("nextOccurrence");
  });

  it("creates a repeating task once", async () => {
    const id = "0198a000-0000-7000-8000-000000000001";
    const input = { id, dueDate: "2027-03-01", recurrenceRule: "FREQ=DAILY" };
    await task(input);

    expect(await tasks.createTask("ui", { title: "x", ...input }, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
  });
});

// What undoing a completion from the history will write: the task is reopened,
// and what the completion created goes into the trash as items of their own.
describe("after a completion was undone", () => {
  async function undone() {
    const first = await weekly();
    await task({ title: "part", parentId: first.id });
    const next = await repeat(first.id);
    const [copy] = value(await tasks.listTasks("ui", { parentId: next.id }, db()));
    value(
      await runChange("ui", db(), async (change) => {
        await change.update("reopen", "task", [first.id], { status: "open", completedAt: null });
        await change.update("trash", "task", [next.id], { deletedAt: change.now });
        await change.update("trash", "task", [copy!.id], {
          deletedAt: change.now,
          trashedWith: next.id,
        });
        return { status: "ok", value: null };
      }),
    );
    return { first, next, copy: copy! };
  }

  it("brings the same occurrence back on completing again", async () => {
    const { first, next, copy } = await undone();

    expect(await complete(first.id)).toMatchObject({
      nextOccurrence: { id: next.id, outcome: "restored" },
    });
    expect(await row(copy.id)).toMatchObject({ trashed: false, parent_id: next.id });
  });

  it("creates a new one if the trash was emptied", async () => {
    const { first, next } = await undone();
    const { mark } = value(await trashService.listTrash("ui", {}, db()));
    value(await trashService.emptyTrash("ui", { mark }, db()));

    const result = await complete(first.id);

    expect(result).toMatchObject({ nextOccurrence: { outcome: "created" } });
    expect(result).not.toMatchObject({ nextOccurrence: { id: next.id } });
  });

  it("respects a deletion by the user afterwards", async () => {
    const { first, next } = await undone();
    await restore(next.id);
    await trash(next.id);

    expect(await complete(first.id)).not.toHaveProperty("nextOccurrence");
  });
});

describe("what the views need to know", () => {
  it("says when the next occurrence is due, also on a repeated request", async () => {
    const first = await weekly();

    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await complete(first.id)).toMatchObject({
        nextOccurrence: { dueDate: "2027-03-08" },
      });
    }
    expect(await reopen(first.id)).toMatchObject({
      nextOccurrence: { outcome: "trashed", dueDate: "2027-03-08" },
    });
  });

  it("says that the series has ended, also on a repeated request", async () => {
    const only = await weekly({ recurrenceRule: "FREQ=WEEKLY;COUNT=1" });

    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await complete(only.id);
      expect(result).toMatchObject({ status: "ok", seriesEnded: true });
      expect(result).not.toHaveProperty("nextOccurrence");
    }
  });

  it("does not call a deleted next occurrence the end", async () => {
    const first = await weekly();
    const next = await repeat(first.id);
    await trash(next.id);

    expect(await complete(first.id)).not.toHaveProperty("seriesEnded");
    await reopen(first.id);
    const again = await complete(first.id);
    expect(again).not.toHaveProperty("seriesEnded");
    expect(again).not.toHaveProperty("nextOccurrence");
  });

  it.each([
    ["FREQ=MONTHLY;BYMONTHDAY=31", ["2027-03-31", "2027-05-31", "2027-07-31"]],
    ["FREQ=WEEKLY;COUNT=2", ["2027-03-08"]],
    ["FREQ=DAILY;UNTIL=20270301", []],
  ])("previews the dates of %s", async (rule, dates) => {
    const series = { rule, start: "2027-03-01", dueDate: "2027-03-01" };

    expect(await previewDates("ui", series, db())).toEqual({ dates });
  });

  it("previews no date before today in the time zone of the user", async () => {
    await setTimeZone("Pacific/Kiritimati");
    const series = { rule: "FREQ=DAILY", start: "2027-02-01", dueDate: "2027-02-01" };

    expect(await previewDates("ui", series, db())).toMatchObject({
      dates: ["2027-03-02", "2027-03-03", "2027-03-04"],
    });
  });
});

describe("a former subtask with a rule of its own", () => {
  it("repeats, although it was once completed with its parent", async () => {
    const parent = await weekly();
    const part = await task({ title: "part", parentId: parent.id });
    await repeat(parent.id);
    await trash(part.id);
    await trash(parent.id);
    await restore(part.id);
    await reopen(part.id);
    await update(part.id, { dueDate: "2027-03-01", recurrenceRule: "FREQ=DAILY" });

    expect(await complete(part.id)).toMatchObject({
      nextOccurrence: { outcome: "created", dueDate: "2027-03-02" },
    });
  });
});

describe("starting the series again", () => {
  const corrected = async (input: object) => {
    const first = await weekly({ recurrenceRule: "FREQ=YEARLY" });
    value(await update(first.id, { dueDate: "2027-03-04", ...input }));
    return complete(first.id);
  };

  it("keeps the rhythm of a corrected date", async () => {
    expect(await corrected({})).toMatchObject({ nextOccurrence: { dueDate: "2028-03-01" } });
  });

  it("counts from the new date if asked to", async () => {
    expect(await corrected({ restartSeries: true })).toMatchObject({
      nextOccurrence: { dueDate: "2028-03-04" },
    });
  });

  it("does not restart behind the end of the rule", async () => {
    const first = await weekly({ recurrenceRule: "FREQ=DAILY;UNTIL=20270310" });

    expect(await update(first.id, { dueDate: "2027-03-20", restartSeries: true })).toMatchObject({
      reason: "recurrence_ends_before_start",
    });
  });
});

describe("a next occurrence that the user deleted", () => {
  async function deleted() {
    const first = await weekly();
    const next = await repeat(first.id);
    await trash(next.id);
    await reopen(first.id);
    return { first, next };
  }
  const preview = (id: string, rule: string, start = "2027-03-01") =>
    previewDates("ui", { rule, start, dueDate: "2027-03-01", taskId: id }, db());

  it("counts while the rule stays, and the preview says so", async () => {
    const { first } = await deleted();
    value(await update(first.id, { title: "Water the herbs" }));

    expect(await preview(first.id, "FREQ=WEEKLY")).toEqual({ blocked: "deleted" });
    expect(await complete(first.id)).not.toHaveProperty("nextOccurrence");
  });

  it.each([
    ["another rule", { recurrenceRule: "FREQ=DAILY" }, "2027-03-02"],
    ["a new start", { dueDate: "2027-03-03", restartSeries: true }, "2027-03-10"],
  ])("does not count after %s", async (_, change, dueDate) => {
    const { first, next } = await deleted();
    value(await update(first.id, change));

    const result = await complete(first.id);

    expect(result).toMatchObject({ nextOccurrence: { outcome: "created", dueDate } });
    expect(result).not.toMatchObject({ nextOccurrence: { id: next.id } });
    expect(await row(next.id)).toMatchObject({ trashed: true, previous_id: null });
  });

  it("does not count in the preview of a rule that is not saved yet", async () => {
    const { first } = await deleted();

    expect(await preview(first.id, "FREQ=DAILY")).toMatchObject({ dates: expect.any(Array) });
  });

  it("does not count if it was also deleted for good", async () => {
    const { first } = await deleted();
    const { mark } = value(await trashService.listTrash("ui", {}, db()));
    value(await trashService.emptyTrash("ui", { mark }, db()));
    value(await update(first.id, { recurrenceRule: "FREQ=DAILY" }));

    expect(await complete(first.id)).toMatchObject({ nextOccurrence: { outcome: "created" } });
  });

  it("counts again if it is deleted after the change", async () => {
    const { first } = await deleted();
    value(await update(first.id, { recurrenceRule: "FREQ=DAILY" }));
    const next = await repeat(first.id);
    await trash(next.id);
    await reopen(first.id);

    expect(await complete(first.id)).not.toHaveProperty("nextOccurrence");
  });

  it("is told apart from one that exists", async () => {
    const first = await weekly();
    await repeat(first.id);

    expect(await preview(first.id, "FREQ=WEEKLY")).toEqual({ blocked: "exists" });
  });
});

describe("reopening through a subtask", () => {
  async function completed() {
    const first = await weekly();
    const next = await repeat(first.id);
    return { first, next, taken: { id: next.id, outcome: "trashed", dueDate: "2027-03-08" } };
  }

  it("says so for a new one, also when the request is repeated", async () => {
    const { first, taken } = await completed();
    const input = { id: crypto.randomUUID(), title: "part", parentId: first.id };

    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await tasks.createTask("ui", input, db())).toMatchObject({ nextOccurrence: taken });
    }
  });

  it("says so for a moved one", async () => {
    const { first, taken } = await completed();
    const other = await task({ title: "part" });

    expect(await tasks.moveTask("ui", other.id, { parentId: first.id }, db())).toMatchObject({
      nextOccurrence: taken,
    });
  });

  it("says so for a restored one", async () => {
    const first = await weekly();
    const part = await task({ title: "part", parentId: first.id });
    await trash(part.id);
    const next = await repeat(first.id);

    expect(await tasks.restoreTask("ui", part.id, {}, db())).toMatchObject({
      nextOccurrence: { id: next.id, outcome: "trashed" },
    });
  });
});

describe("a stored rule that cannot be calculated", () => {
  it("lets the task be completed and says why nothing follows", async () => {
    const first = await weekly();
    await query(`update tasks set recurrence_rule = 'FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO'`);

    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await complete(first.id);
      expect(result).toMatchObject({ status: "ok", ruleUnsupported: true });
      expect(result).not.toHaveProperty("nextOccurrence");
    }
    expect(await count()).toBe(1);
  });
});
