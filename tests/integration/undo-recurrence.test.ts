// Undoing what concerns repeating tasks: the next occurrence of a completion, a
// series after undoing, and the rules of a task that repeats.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as tags from "@/server/services/tags";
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
  // Only the date is faked, so that the database driver keeps its timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-01T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const h = helpers(() => database);
const { db, done, task, getTask, undo, undone, entry } = h;

type Next = { nextOccurrence?: { id: string; outcome: string } };

const weekly = (input: object = {}) =>
  task({ title: "Water", dueDate: "2027-03-01", recurrenceRule: "FREQ=WEEKLY", ...input });
async function complete(id: string) {
  const result = await tasks.completeTask("ui", id, {}, db());
  expect(result.status).toBe("ok");
  return result as typeof result & Next & { changeId: string };
}
const nextId = async (id: string) => (await complete(id)).nextOccurrence!.id;

/** Every task of the series, with what links them. */
const series = () =>
  h.query<{ id: string; status: string; trashed: boolean; previous_id: string | null }>(
    `select id, status, deleted_at is not null as trashed, previous_id
     from tasks where parent_id is null order by created_at, id`,
  );
const liveOpen = async () => (await series()).filter((t) => !t.trashed && t.status === "open");

async function refusal(changeId: string) {
  const before = await h.content();
  const result = await undo(changeId);
  expect(await h.content()).toEqual(before);
  return result.status === "refused" ? result.reason : result;
}

describe("undoing a completion of a repeating task", () => {
  it("reopens it and takes the next occurrence back, like reopening", async () => {
    const first = await weekly();
    await task({ title: "Fill the can", parentId: first.id });
    const completed = await complete(first.id);
    const next = completed.nextOccurrence!.id;

    const undoing = await undone(completed.changeId);
    expect(await getTask(first.id)).toMatchObject({ status: "open" });
    expect(await getTask(next)).toMatchObject({
      deletedAt: expect.any(Date),
      trashedWith: first.id,
      previousId: first.id,
    });
    // Its copied subtask went along.
    expect(
      await h.query(`select 1 from tasks where trashed_with = '${next}' and deleted_at is not null`),
    ).toHaveLength(1);
    const listed = value(await trash.listTrash("ui", {}, db()));
    expect(listed.entries).toMatchObject([{ id: next, withdrawn: true, tasks: 1 }]);

    // The redo brings the same one back, not a second one.
    await undone(undoing.changeId);
    expect(await getTask(next)).toMatchObject({ deletedAt: null, previousId: first.id });
    expect(await series()).toHaveLength(2);
    expect(await liveOpen()).toEqual([expect.objectContaining({ id: next })]);
  });

  it("goes on with the same occurrence when the task is completed again", async () => {
    const first = await weekly();
    const completed = await complete(first.id);
    await undone(completed.changeId);

    const again = await complete(first.id);
    expect(again.nextOccurrence).toMatchObject({
      id: completed.nextOccurrence!.id,
      outcome: "restored",
    });
    expect(await series()).toHaveLength(2);

    // Also the undo of that, although it restored and did not create.
    await undone(again.changeId);
    expect(await getTask(completed.nextOccurrence!.id)).toMatchObject({
      deletedAt: expect.any(Date),
      trashedWith: first.id,
    });
    expect(await nextId(first.id)).toBe(completed.nextOccurrence!.id);
  });

  it.each([
    ["the next occurrence", (id: string) => tasks.updateTask("ui", id, { notes: "x" }, db())],
    ["its completion", (id: string) => tasks.completeTask("ui", id, {}, db())],
  ])("conflicts after a change of %s, also when it was brought back", async (_, change) => {
    const first = await weekly();
    const created = await complete(first.id);
    await undone(created.changeId);
    const restored = await complete(first.id);
    await change(restored.nextOccurrence!.id);

    for (const changeId of [restored.changeId]) {
      expect(await undo(changeId)).toMatchObject({ status: "conflict" });
      expect((await entry(changeId)).undo).toEqual({ possible: false, reason: "changed_since" });
    }
    expect((await getTask(first.id)).status).toBe("completed");
  });

  it("ignores that a tag of the next occurrence was deleted since", async () => {
    const label = await h.tag("garden");
    const first = await weekly({ tagIds: [label.id] });
    const completed = await complete(first.id);
    await tags.deleteTag("ui", label.id, {}, db());

    // The reopened task had the tag too, but the completion did not change it.
    await undone(completed.changeId);
    expect((await getTask(completed.nextOccurrence!.id)).deletedAt).not.toBeNull();
  });

  it("is refused when the next occurrence has new subtasks", async () => {
    const first = await weekly();
    const completed = await complete(first.id);
    await task({ parentId: completed.nextOccurrence!.id });
    expect(await refusal(completed.changeId)).toBe("has_subtasks");
  });

  // The completion detaches a next occurrence that the user deleted before a new
  // series began. Undoing has to free the link before it gives it back.
  it("gives a deleted former occurrence its link back", async () => {
    const first = await weekly();
    const old = await nextId(first.id);
    await tasks.trashTask("ui", old, {}, db());
    await tasks.reopenTask("ui", first.id, {}, db());
    await tasks.updateTask("ui", first.id, { recurrenceRule: "FREQ=DAILY" }, db());
    const completed = await complete(first.id);
    const fresh = completed.nextOccurrence!.id;
    expect(await getTask(old)).toMatchObject({ previousId: null });

    const undoing = await undone(completed.changeId);
    expect(await getTask(old)).toMatchObject({ previousId: first.id });
    expect(await getTask(fresh)).toMatchObject({
      previousId: null,
      trashedWith: null,
      deletedAt: expect.any(Date),
    });

    await undone(undoing.changeId);
    expect(await getTask(old)).toMatchObject({ previousId: null });
    expect(await getTask(fresh)).toMatchObject({ previousId: first.id, deletedAt: null });
    expect(await liveOpen()).toEqual([expect.objectContaining({ id: fresh })]);
  });

  it("of a series that ended reopens the task and can be redone", async () => {
    const first = await weekly({ recurrenceRule: "FREQ=WEEKLY;COUNT=1" });
    const completed = await complete(first.id);
    const undoing = await undone(completed.changeId);
    await undone(undoing.changeId);
    expect(await series()).toHaveLength(1);
  });

  it("leaves a next occurrence that the user deleted as deleted", async () => {
    const first = await weekly();
    const next = await nextId(first.id);
    await tasks.trashTask("ui", next, {}, db());
    await tasks.reopenTask("ui", first.id, {}, db());
    const completed = await complete(first.id);
    await undone(completed.changeId);

    expect((await complete(first.id)).nextOccurrence).toBeUndefined();
    expect(await series()).toHaveLength(2);
  });
});

describe("undoing other changes of a series", () => {
  it("completes again after a reopening, with the same next occurrence", async () => {
    const first = await weekly();
    const next = await nextId(first.id);
    const reopened = await done(tasks.reopenTask("ui", first.id, {}, db()));

    const undoing = await undone(reopened.changeId);
    expect(await getTask(next)).toMatchObject({ deletedAt: null, trashedWith: null });
    expect((await getTask(first.id)).status).toBe("completed");

    await undone(undoing.changeId);
    expect(await getTask(next)).toMatchObject({ trashedWith: first.id });
    expect(await nextId(first.id)).toBe(next);
  });

  it("takes a restored occurrence back again, and the series goes on", async () => {
    const first = await weekly();
    const completed = await complete(first.id);
    const next = completed.nextOccurrence!.id;
    await tasks.reopenTask("ui", first.id, {}, db());
    const restored = await done(tasks.restoreTask("ui", next, {}, db()));

    await undone(restored.changeId);
    expect(await getTask(next)).toMatchObject({ trashedWith: first.id });
    // Not as one that the user deleted.
    expect(await nextId(first.id)).toBe(next);
  });

  // A new rule starts a new series, which forgets an occurrence that the user
  // deleted. Undoing the new rule must bring that memory back, and redo it again.
  it("counts a deleted occurrence again after the new rule is undone", async () => {
    const first = await weekly();
    const next = await nextId(first.id);
    await tasks.trashTask("ui", next, {}, db());
    await tasks.reopenTask("ui", first.id, {}, db());
    const changed = await done(
      tasks.updateTask("ui", first.id, { recurrenceRule: "FREQ=DAILY" }, db()),
    );

    const undoing = await undone(changed.changeId);
    const completed = await complete(first.id);
    expect(completed.nextOccurrence).toBeUndefined();
    await undone(completed.changeId);

    await undone(undoing.changeId);
    expect((await getTask(first.id)).recurrenceRule).toBe("FREQ=DAILY");
    expect((await complete(first.id)).nextOccurrence).toMatchObject({ outcome: "created" });
  });

  it("gives a removed rule back with its start", async () => {
    const first = await weekly();
    const removed = await done(
      tasks.updateTask("ui", first.id, { recurrenceRule: null }, db()),
    );
    await undone(removed.changeId);
    expect(await getTask(first.id)).toMatchObject({
      recurrenceRule: "FREQ=WEEKLY",
      recurrenceStart: "2027-03-01",
    });
  });

  it("removes the tags that creating a task had made, and brings them back", async () => {
    const made = await done<{ id: string }>(
      tasks.createTask("ui", { title: "New", tagNames: ["fresh"], subtasks: [{ title: "Sub" }] }, db()),
    );
    const undoing = await undone(made.changeId);
    expect(await h.query("select 1 from tags")).toHaveLength(0);
    expect((await getTask(made.value.id)).deletedAt).not.toBeNull();
    await undone(undoing.changeId);
    expect((await getTask(made.value.id)).tagIds).toHaveLength(1);
  });
});

describe("the rules of a repeating task", () => {
  it("refuse to remove the due date under a rule that was added since", async () => {
    const one = await task();
    const dated = await done(tasks.updateTask("ui", one.id, { dueDate: "2027-03-02" }, db()));
    await tasks.updateTask("ui", one.id, { recurrenceRule: "FREQ=DAILY" }, db());
    expect(await refusal(dated.changeId)).toBe("recurrence_without_date");
  });

  it("refuse to make a task a subtask again that repeats by now", async () => {
    const parent = await task();
    const sub = await task({ parentId: parent.id, dueDate: "2027-03-02" });
    const moved = await done(tasks.moveTask("ui", sub.id, { parentId: null }, db()));
    await tasks.updateTask("ui", sub.id, { recurrenceRule: "FREQ=DAILY" }, db());
    expect(await refusal(moved.changeId)).toBe("recurrence_on_subtask");
  });
});

describe("redoing a rule change", () => {
  it("starts the series again, although its next occurrence was deleted meanwhile", async () => {
    const first = await weekly();
    const daily = await done(
      tasks.updateTask("ui", first.id, { recurrenceRule: "FREQ=DAILY" }, db()),
    );
    const undoing = await undone(daily.changeId);
    const next = await nextId(first.id);
    await done(tasks.trashTask("ui", next, {}, db()));
    await done(tasks.reopenTask("ui", first.id, {}, db()));
    await undone(undoing.changeId);

    const completed = await complete(first.id);
    expect(completed.nextOccurrence).toMatchObject({ outcome: "created" });
    expect(await liveOpen()).toHaveLength(1);
  });
});

describe("deleted items", () => {
  it("leave no text behind, also not in undos", async () => {
    const first = await weekly({ title: "Secret errand", notes: "Secret note" });
    await task({ title: "Secret part", parentId: first.id });
    const completed = await complete(first.id);
    const undoing = await undone(completed.changeId);
    await undone(undoing.changeId);
    const edited = await done(
      tasks.updateTask("ui", first.id, { title: "Secret other" }, db()),
    );
    await undone(edited.changeId);
    for (const { id } of await series()) {
      await tasks.trashTask("ui", id, {}, db());
    }
    await h.emptyTrash();

    expect(
      await h.query(
        "select 1 from audit_log where before::text like '%Secret%' or after::text like '%Secret%'",
      ),
    ).toHaveLength(0);
    const page = await h.history({ limit: 100 });
    expect(JSON.stringify(page)).not.toContain("Secret");
    expect(await refusal(completed.changeId)).toBe("deleted_for_good");
  });
});

describe("a task that was planned since", () => {
  const plan = (taskId: string) =>
    done<{ id: string }>(
      blocks.createBlock("ui", { taskId, start: "2027-03-08T09:00", minutes: 30 }, db()),
    );
  const planned = [
    ["itself", async (id: string) => id],
    [
      "a copied subtask of it",
      async (id: string) =>
        (await h.query<{ id: string }>(`select id from tasks where parent_id = '${id}'`))[0]!.id,
    ],
  ] as const;

  it.each(planned)("stays when the previous one is reopened: %s", async (_, target) => {
    const first = await weekly();
    await task({ title: "Fill the can", parentId: first.id });
    const next = await nextId(first.id);
    await plan(await target(next));

    const reopened = await tasks.reopenTask("ui", first.id, {}, db());
    expect(reopened).toMatchObject({ nextOccurrence: { id: next, outcome: "kept" } });
    expect((await getTask(next)).deletedAt).toBeNull();
    // Completing again finds it, and there is no second one.
    expect((await complete(first.id)).nextOccurrence).toMatchObject({ outcome: "kept" });
    expect(await series()).toHaveLength(2);
  });

  it("is not taken back by undoing the completion, or the redo of it", async () => {
    const first = await weekly();
    await task({ title: "Fill the can", parentId: first.id });
    const completed = await complete(first.id);
    const next = completed.nextOccurrence!.id;
    const redo = await undone((await undone(completed.changeId)).changeId);

    const [part] = await h.query<{ id: string }>(
      `select id from tasks where parent_id = '${next}'`,
    );
    const block = await plan(part!.id);
    expect(await refusal(redo.changeId)).toBe("task_planned");

    // Without the block it can be taken back again.
    await done(blocks.removeBlock("ui", block.value.id, {}, db()));
    await undone(redo.changeId);
    expect((await getTask(next)).deletedAt).not.toBeNull();
  });

  it("is not taken back by undoing its creation", async () => {
    const made = await done<{ id: string }>(tasks.createTask("ui", { title: "Task" }, db()));
    await plan(made.value.id);
    expect(await refusal(made.changeId)).toBe("task_planned");
  });
});
