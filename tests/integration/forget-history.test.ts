// The history is kept for 6 months: what is older loses its content, is not
// listed and cannot be undone. The items themselves stay as they are.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { forgetOldChanges } from "@/server/services/change";
import * as focus from "@/server/services/focus";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase, value } from "./support/services";
import { ui } from "./support/authors";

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
const { db, done, query, task, project, tag, getTask, undo, history } = h;

const forget = (batch?: number) => forgetOldChanges(db(), batch);

/** Moves everything that happened so far back in time. */
const age = (by = "7 months") =>
  query(`update audit_log set created_at = created_at - interval '${by}'`);

/** Puts one change this long after the point that is 6 months ago. */
const place = (changeId: string, offset: string) =>
  query(
    `update audit_log set created_at = now() - interval '6 months' + interval '${offset}'
     where change_id = '${changeId}'`,
  );

type Row = { change_id: string; empty: boolean; json_null: boolean };
const rows = () =>
  query<Row>(
    `select change_id, before is null and after is null as empty,
       coalesce(before = 'null'::jsonb, false) or coalesce(after = 'null'::jsonb, false)
         as json_null
     from audit_log order by seq`,
  );
const emptyOf = async (changeId: string) =>
  (await rows()).filter((row) => row.change_id === changeId).map((row) => row.empty);

const made = (input: object = {}) =>
  done<{ id: string }>(tasks.createTask(ui, { title: "T", ...input }, db()));

const tables = [
  "projects",
  "tasks",
  "tags",
  "task_tags",
  "focus_sessions",
];
const everything = () =>
  Promise.all(
    tables.map((table) => query(`select to_jsonb(t) as row from ${table} t order by 1`)),
  );

const deleteForGood = async (id: string) => {
  const { entries } = value(await trash.listTrash(ui, {}, db()));
  const { mark } = entries.find((entry) => entry.id === id)!;
  value(await trash.deleteTaskForGood(ui, id, { mark }, db()));
};

describe("forgetOldChanges", () => {
  it("empties what is older than 6 months, and nothing newer", async () => {
    const old = await made();
    const justOlder = await made();
    const justNewer = await made();
    const recent = await made();
    await place(old.changeId, "-1 year");
    await place(justOlder.changeId, "-1 minute");
    await place(justNewer.changeId, "1 minute");
    const kept = await query(
      `select * from audit_log where change_id in ('${justNewer.changeId}', '${recent.changeId}')
       order by seq`,
    );
    const facts = () =>
      query(
        `select seq, change_id, actor, action, entity_type, entity_id, undo_of, created_at
         from audit_log order by seq`,
      );
    const before = await facts();

    expect(await forget()).toBe(2);

    expect(await emptyOf(old.changeId)).toEqual([true]);
    expect(await emptyOf(justOlder.changeId)).toEqual([true]);
    expect(await emptyOf(justNewer.changeId)).toEqual([false]);
    expect(await emptyOf(recent.changeId)).toEqual([false]);
    // SQL nulls, and the rows keep their facts.
    expect((await rows()).some((row) => row.json_null)).toBe(false);
    expect(await facts()).toEqual(before);
    expect(
      await query(
        `select * from audit_log where change_id in ('${justNewer.changeId}', '${recent.changeId}')
         order by seq`,
      ),
    ).toEqual(kept);
    // A second run finds nothing.
    expect(await forget()).toBe(0);
    expect(await facts()).toEqual(before);
  });

  it("takes several batches, and each change as a whole", async () => {
    const changes = [];
    for (let n = 0; n < 5; n++) changes.push(await made({ subtasks: [{ title: "S" }] }));
    const large = await made({ subtasks: Array.from({ length: 100 }, () => ({ title: "S" })) });
    await age();

    expect(await forget(2)).toBe(6);

    expect(await emptyOf(large.changeId)).toEqual(Array(101).fill(true));
    expect((await rows()).every((row) => row.empty)).toBe(true);
  });

  it("changes no item, and the trash still works", async () => {
    const home = await project();
    await tag("garden");
    const planned = await task({ projectId: home.id, tagNames: ["garden"] });
    const trashed = await task({ title: "Trashed" });
    const doomed = await task({ title: "Doomed" });
    const session = value(await focus.startFocus(ui, { kind: "focus", taskId: planned.id }, db()));
    const seen = { expectedVersion: session.version };
    value(await focus.finishFocus(ui, session.id, seen, db()));
    const series = await task({ dueDate: "2027-05-03", recurrenceRule: "FREQ=DAILY" });
    value(await tasks.skipOccurrence(ui, series.id, { occurrenceDate: "2027-05-04" }, db()));
    value(await tasks.completeTask(ui, series.id, { occurrenceDate: "2027-05-03" }, db()));
    value(await tasks.trashTask(ui, trashed.id, {}, db()));
    value(await tasks.trashTask(ui, doomed.id, {}, db()));
    await age();
    const before = await everything();
    expect(before.every((table) => table.length > 0)).toBe(true);

    await forget();

    expect(await everything()).toEqual(before);
    expect(value(await tasks.restoreTask(ui, trashed.id, {}, db()))).toMatchObject({
      title: "Trashed",
      deletedAt: null,
    });
    await deleteForGood(doomed.id);
    expect(await getTask(doomed.id)).toBeUndefined();
  });

  it("does not let a repeated request bring back what was deleted for good", async () => {
    const { value: created } = await made();
    value(await tasks.trashTask(ui, created.id, {}, db()));
    await deleteForGood(created.id);
    await age();
    await forget();

    expect(await tasks.createTask(ui, { id: created.id, title: "T" }, db())).toEqual({
      status: "not_found",
    });
    expect(await query("select 1 from tasks")).toHaveLength(0);
  });
});

describe("the history after 6 months", () => {
  it("is not listed, and the pages end there", async () => {
    const old = await made();
    const edge = await made();
    await place(old.changeId, "-1 year");
    await place(edge.changeId, "-1 minute");
    const first = await made();
    await place(first.changeId, "1 minute");
    const second = await made();
    const renamed = await done(tasks.updateTask(ui, old.value.id, { title: "New" }, db()));
    const ids = (page: { entries: { changeId: string }[] }) =>
      page.entries.map((entry) => entry.changeId);

    const one = await history({ limit: 2 });
    expect(ids(one)).toEqual([renamed.changeId, second.changeId]);
    const two = await history({ limit: 2, before: one.nextBefore });
    expect(ids(two)).toEqual([first.changeId]);
    expect(two.nextBefore).toBeNull();

    const ofItem = await history({ limit: 1, item: { kind: "task", id: old.value.id } });
    expect(ids(ofItem)).toEqual([renamed.changeId]);
    expect(ofItem.nextBefore).toBeNull();
    expect(await history({ item: { kind: "task", id: edge.value.id } })).toEqual({
      entries: [],
      nextBefore: null,
    });
  });

  it("is empty if everything is older", async () => {
    await made();
    await age();

    expect(await history()).toEqual({ entries: [], nextBefore: null });
  });

  it("cannot be undone, also before the content is removed", async () => {
    const { value: created, changeId } = await made();
    await place(changeId, "-1 minute");
    const refused = { status: "refused", reason: "too_old" };

    expect(await undo(changeId)).toEqual(refused);
    await forget();
    expect(await undo(changeId)).toEqual(refused);
    expect(await getTask(created.id)).toMatchObject({ deletedAt: null });

    const young = await made();
    await place(young.changeId, "1 minute");
    expect(await undo(young.changeId)).toMatchObject({ status: "ok" });
  });
});
