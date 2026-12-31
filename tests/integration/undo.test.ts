// Undoing changes from the history, against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runChange } from "@/server/services/change";
import * as projects from "@/server/services/projects";
import { ok } from "@/server/services/results";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";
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
const {
  db,
  done,
  task,
  project,
  tag,
  getTask,
  getProject,
  getTag,
  undo,
  undone,
  content,
  auditCount,
  emptyTrash,
} = h;

const unknownId = "0198a000-0000-7000-8000-000000000000";

/** The refusal or conflict, after checking that it wrote nothing. */
async function rejected(changeId: string) {
  const before = await content();
  const rows = await auditCount();
  const result = await undo(changeId);
  expect(await content()).toEqual(before);
  expect(await auditCount()).toBe(rows);
  return result;
}
const refusal = async (changeId: string) => {
  const result = await rejected(changeId);
  return result.status === "refused" ? result.reason : result;
};

/** The conflicting fields by item title. */
async function conflicts(changeId: string) {
  const result = await rejected(changeId);
  if (result.status !== "conflict") throw new Error(`No conflict: ${JSON.stringify(result)}`);
  return Object.fromEntries(
    result.conflicts.map((item) => [item.title, item.fields.map((f) => f.field).sort()]),
  );
}

const trashed = async (id: string) => !!(await getTask(id)).deletedAt;

type Items = { parent: string; one: string; two: string; home: string; other: string; label: string };

/** A parent with two subtasks in a project, all with a tag, and a second project. */
async function family(): Promise<Items> {
  const home = await project({ name: "Home" });
  const other = await project({ name: "Other" });
  const label = await tag("label");
  const parent = await task({ title: "Parent", projectId: home.id, tagIds: [label.id] });
  const one = await task({ title: "One", parentId: parent.id, tagIds: [label.id] });
  const two = await task({ title: "Two", parentId: parent.id });
  return { parent: parent.id, one: one.id, two: two.id, home: home.id, other: other.id, label: label.id };
}

/** Every action that changes something that exists. */
const actions: [string, (f: Items) => Promise<{ status: string }>][] = [
  ["updateTask", (f) => tasks.updateTask("ui", f.parent, { title: "New", notes: "n", priority: "high", dueDate: "2027-03-28", dueTime: "02:30", estimateMinutes: 5 }, db())],
  ["completeTask with subtasks", (f) => tasks.completeTask("ui", f.parent, {}, db())],
  ["completeTask of a subtask", (f) => tasks.completeTask("ui", f.one, {}, db())],
  ["moveTask to a project", (f) => tasks.moveTask("ui", f.parent, { projectId: f.other }, db())],
  ["moveTask to the Inbox", (f) => tasks.moveTask("ui", f.parent, { projectId: null }, db())],
  ["moveTask out of the parent", (f) => tasks.moveTask("ui", f.one, { parentId: null }, db())],
  ["moveTask within the list", (f) => tasks.moveTask("ui", f.two, { after: null }, db())],
  ["trashTask", (f) => tasks.trashTask("ui", f.parent, {}, db())],
  ["assignTags", (f) => tags.assignTags("ui", f.parent, { tagIds: [] }, db())],
  ["renameTag", (f) => tags.renameTag("ui", f.label, { name: "renamed" }, db())],
  ["deleteTag", (f) => tags.deleteTag("ui", f.label, {}, db())],
  ["updateProject", (f) => projects.updateProject("ui", f.home, { name: "New", color: "#000000" }, db())],
  ["archiveProject", (f) => projects.archiveProject("ui", f.home, {}, db())],
  ["moveProject", (f) => projects.moveProject("ui", f.other, { after: null }, db())],
  ["trashProject", (f) => projects.trashProject("ui", f.home, {}, db())],
];

/** Actions that need an earlier one. */
const second: typeof actions = [
  ["reopenTask with its parent", async (f) => {
    await tasks.completeTask("ui", f.parent, {}, db());
    return tasks.reopenTask("ui", f.one, {}, db());
  }],
  ["restoreTask with subtasks", async (f) => {
    await tasks.trashTask("ui", f.parent, {}, db());
    return tasks.restoreTask("ui", f.parent, {}, db());
  }],
  ["restoreTask of a subtask alone, without its parent", async (f) => {
    await tasks.trashTask("ui", f.parent, {}, db());
    return tasks.restoreTask("ui", f.one, {}, db());
  }],
  ["restoreProject", async (f) => {
    await projects.trashProject("ui", f.home, {}, db());
    return projects.restoreProject("ui", f.home, {}, db());
  }],
  ["unarchiveProject", async (f) => {
    await projects.archiveProject("ui", f.home, {}, db());
    return projects.unarchiveProject("ui", f.home, {}, db());
  }],
  ["moveTask under a completed task", async () => {
    const target = await task({ title: "Target" });
    const child = await task({ title: "Child" });
    const gone = await task({ title: "Gone", parentId: child.id });
    await tasks.trashTask("ui", gone.id, {}, db());
    await tasks.completeTask("ui", target.id, {}, db());
    return tasks.moveTask("ui", child.id, { parentId: target.id }, db());
  }],
];

describe("undoing an action", () => {
  it.each([...actions, ...second])("takes back %s, and its undo again", async (_, action) => {
    const result = await action(await family());
    const changeId = (result as unknown as { changeId: string }).changeId;
    expect(changeId).toBeTruthy();
    const after = await content();
    // The state before the action is what its audit rows say.
    const rows = await h.query<{ entity_id: string; before: Record<string, unknown> | null }>(
      `select entity_id, before from audit_log where change_id = '${changeId}'`,
    );
    const before = { ...after };
    for (const row of rows) {
      if (!row.before) continue;
      const copy = { ...row.before };
      delete copy.version;
      delete copy.updatedAt;
      before[row.entity_id] = copy;
    }

    const undoing = await undone(changeId);
    expect(await content()).toEqual(before);

    await undone(undoing.changeId);
    expect(await content()).toEqual(after);
  });

  it("records the actor, the token and the undone change", async () => {
    const tokenId = "0198a000-0000-7000-8000-000000000001";
    const one = await task();
    const { changeId } = await done(tasks.completeTask("ui", one.id, {}, db()));
    const result = await undone(changeId, { actor: "mcp", tokenId });
    expect(result.value).toEqual({ undone: changeId });

    const rows = await h.query(
      `select actor, token_id, action, undo_of from audit_log where change_id = '${result.changeId}'`,
    );
    expect(rows).toEqual([{ actor: "mcp", token_id: tokenId, action: "reopen", undo_of: changeId }]);
  });

  it("does not find an unknown change and refuses what is no ID", async () => {
    expect(await undo(unknownId)).toEqual({ status: "not_found" });
    expect(await undo("nothing")).toMatchObject({ status: "invalid", reason: "invalid_input" });
  });
});

describe("undoing a creation", () => {
  it("moves a task into the trash, and the undo of that restores it", async () => {
    const label = await tag("label");
    const made = await done<{ id: string }>(
      tasks.createTask("ui", { title: "New", tagIds: [label.id] }, db()),
    );
    const undoing = await undone(made.changeId);
    expect(await getTask(made.value.id)).toMatchObject({
      deletedAt: expect.any(Date),
      trashedWith: null,
      tagIds: [label.id],
    });
    await undone(undoing.changeId);
    expect(await trashed(made.value.id)).toBe(false);
  });

  it("also completes the parent again that the creation had reopened", async () => {
    const parent = await task();
    await tasks.completeTask("ui", parent.id, {}, db());
    const completed = (await getTask(parent.id)).completedAt;
    const made = await done<{ id: string }>(
      tasks.createTask("ui", { title: "Sub", parentId: parent.id }, db()),
    );
    await undone(made.changeId);
    expect(await getTask(parent.id)).toMatchObject({ status: "completed", completedAt: completed });
    expect(await trashed(made.value.id)).toBe(true);
  });

  it("moves a project into the trash", async () => {
    const made = await done<{ id: string }>(projects.createProject("ui", { name: "New" }, db()));
    await undone(made.changeId);
    expect((await getProject(made.value.id)).deletedAt).toBeInstanceOf(Date);
  });

  it("removes an unused tag, also from tasks in the trash, and brings it back", async () => {
    const made = await done<{ id: string }>(tags.createTag("ui", { name: "new" }, db()));
    const one = await task({ tagIds: [made.value.id] });
    await tasks.trashTask("ui", one.id, {}, db());

    const undoing = await undone(made.changeId);
    expect(await getTag(made.value.id)).toBeUndefined();
    expect((await getTask(one.id)).tagIds).toEqual([]);

    await undone(undoing.changeId);
    expect(await getTag(made.value.id)).toMatchObject({ name: "new" });
    expect((await getTask(one.id)).tagIds).toEqual([made.value.id]);
  });

  it("keeps a tag that a task uses by now", async () => {
    const made = await done<{ id: string }>(tags.createTag("ui", { name: "new" }, db()));
    await task({ tagIds: [made.value.id] });
    expect(await refusal(made.changeId)).toBe("tag_in_use");
  });

  it.each([
    ["the title", { title: "Changed" }, ["title"]],
    ["the notes and the date", { notes: "x", dueDate: "2027-01-01" }, ["dueDate", "notes"]],
  ])("conflicts with a later change of %s", async (_, input, fields) => {
    const made = await done<{ id: string }>(tasks.createTask("ui", { title: "New" }, db()));
    await tasks.updateTask("ui", made.value.id, input, db());
    const title = (await getTask(made.value.id)).title;
    expect(await conflicts(made.changeId)).toEqual({ [title]: fields });
  });

  it("conflicts when it is in the trash already", async () => {
    const made = await done<{ id: string }>(tasks.createTask("ui", { title: "New" }, db()));
    await tasks.trashTask("ui", made.value.id, {}, db());
    expect(await conflicts(made.changeId)).toEqual({ New: ["deletedAt"] });
  });

  it("is not stopped by a changed order", async () => {
    await task();
    const made = await done<{ id: string }>(tasks.createTask("ui", { title: "New" }, db()));
    await tasks.moveTask("ui", made.value.id, { after: null }, db());
    await undone(made.changeId);
    expect(await trashed(made.value.id)).toBe(true);
  });

  it("is refused for a task that has subtasks by now", async () => {
    const made = await done<{ id: string }>(tasks.createTask("ui", { title: "New" }, db()));
    await task({ parentId: made.value.id });
    expect(await refusal(made.changeId)).toBe("has_subtasks");
  });

  it("is refused for a project that has tasks by now", async () => {
    const made = await done<{ id: string }>(projects.createProject("ui", { name: "New" }, db()));
    await task({ projectId: made.value.id });
    expect(await refusal(made.changeId)).toBe("project_not_empty");
  });
});

describe("conflicts", () => {
  it("name each item, field, what was written and what is there", async () => {
    const home = await project({ name: "Home" });
    const work = await project({ name: "Work" });
    const one = await task({ title: "One" });
    const { changeId } = await done(tasks.moveTask("ui", one.id, { projectId: home.id }, db()));
    await tasks.moveTask("ui", one.id, { projectId: work.id }, db());

    expect(await rejected(changeId)).toEqual({
      status: "conflict",
      total: 1,
      conflicts: [
        {
          kind: "task",
          id: one.id,
          title: "One",
          fields: [
            {
              field: "projectId",
              written: { id: home.id, name: "Home" },
              current: { id: work.id, name: "Work" },
            },
          ],
        },
      ],
    });
  });

  it.each([
    ["updateTask", { B: ["title"] }, (f: Items) => tasks.updateTask("ui", f.parent, { title: "A" }, db()), (f: Items) => tasks.updateTask("ui", f.parent, { title: "B" }, db())],
    ["completeTask", { Parent: ["completedAt", "status"], Two: ["completedAt", "status"] }, (f: Items) => tasks.completeTask("ui", f.parent, {}, db()), (f: Items) => tasks.reopenTask("ui", f.two, {}, db())],
    ["reopenTask", { Two: ["completedAt", "status"] }, async (f: Items) => { await tasks.completeTask("ui", f.two, {}, db()); return tasks.reopenTask("ui", f.two, {}, db()); }, (f: Items) => tasks.completeTask("ui", f.two, {}, db())],
    ["trashTask", { Parent: ["deletedAt"], One: ["deletedAt", "trashedWith"], Two: ["deletedAt", "trashedWith"] }, (f: Items) => tasks.trashTask("ui", f.parent, {}, db()), (f: Items) => tasks.restoreTask("ui", f.parent, {}, db())],
    ["restoreTask", { Parent: ["deletedAt"], One: ["deletedAt", "trashedWith"], Two: ["deletedAt", "trashedWith"] }, async (f: Items) => { await tasks.trashTask("ui", f.parent, {}, db()); return tasks.restoreTask("ui", f.parent, {}, db()); }, (f: Items) => tasks.trashTask("ui", f.parent, {}, db())],
    ["assignTags", { Parent: ["tagIds"] }, (f: Items) => tags.assignTags("ui", f.parent, { tagIds: [] }, db()), async (f: Items) => tags.assignTags("ui", f.parent, { tagIds: [(await tag("x")).id] }, db())],
    ["renameTag", { c: ["name"] }, (f: Items) => tags.renameTag("ui", f.label, { name: "b" }, db()), (f: Items) => tags.renameTag("ui", f.label, { name: "c" }, db())],
    ["updateProject", { C: ["name"] }, (f: Items) => projects.updateProject("ui", f.home, { name: "B" }, db()), (f: Items) => projects.updateProject("ui", f.home, { name: "C" }, db())],
    ["archiveProject", { Home: ["archivedAt"] }, (f: Items) => projects.archiveProject("ui", f.home, {}, db()), (f: Items) => projects.unarchiveProject("ui", f.home, {}, db())],
    ["trashProject", { Home: ["deletedAt"], Parent: ["deletedAt", "trashedWith"], One: ["deletedAt", "trashedWith"], Two: ["deletedAt", "trashedWith"] }, (f: Items) => projects.trashProject("ui", f.home, {}, db()), (f: Items) => projects.restoreProject("ui", f.home, {}, db())],
  ])("stop the undo of %s after a later change of the same field", async (_, expected, action, later) => {
    const f = await family();
    const { changeId } = await done(action(f));
    await done(later(f));
    const found = await conflicts(changeId);
    expect(found).toEqual(expected);
  });

  it("leave a field alone that the change did not touch", async () => {
    const one = await task({ title: "A" });
    const { changeId } = await done(tasks.updateTask("ui", one.id, { title: "B" }, db()));
    await tasks.updateTask("ui", one.id, { notes: "later", priority: "low" }, db());
    await tasks.completeTask("ui", one.id, {}, db());
    await undone(changeId);
    expect(await getTask(one.id)).toMatchObject({
      title: "A",
      notes: "later",
      priority: "low",
      status: "completed",
    });
  });

  it("stop the whole change for one item", async () => {
    const f = await family();
    const { changeId } = await done(tasks.completeTask("ui", f.parent, {}, db()));
    await tasks.reopenTask("ui", f.two, {}, db());
    await conflicts(changeId);
    expect((await getTask(f.one)).status).toBe("completed");
  });

  it("list a limited number of items and the total", async () => {
    const parent = await task();
    for (let i = 0; i < 55; i++) await task({ title: `Sub ${i}`, parentId: parent.id });
    const { changeId } = await done(tasks.completeTask("ui", parent.id, {}, db()));
    await tasks.trashTask("ui", parent.id, {}, db());
    await tasks.restoreTask("ui", parent.id, {}, db());
    await h.query("update tasks set completed_at = now()");
    const result = await rejected(changeId);
    expect(result).toMatchObject({ status: "conflict", total: 56 });
    expect(result.status === "conflict" && result.conflicts).toHaveLength(50);
  });
});

describe("references and rules", () => {
  it("refuses to move a task back into a project in the trash", async () => {
    const home = await project();
    const one = await task({ projectId: home.id });
    const { changeId } = await done(tasks.moveTask("ui", one.id, { projectId: null }, db()));
    await projects.trashProject("ui", home.id, {}, db());
    expect(await refusal(changeId)).toBe("project_in_trash");
  });

  it("refuses to restore a task into a project that was trashed since", async () => {
    const home = await project();
    const one = await task({ projectId: home.id });
    const { changeId } = await done(tasks.trashTask("ui", one.id, {}, db()));
    await projects.trashProject("ui", home.id, {}, db());
    expect(await refusal(changeId)).toBe("project_in_trash");
  });

  it("refuses a project that was deleted for good", async () => {
    const home = await project();
    const one = await task({ projectId: home.id });
    const { changeId } = await done(tasks.moveTask("ui", one.id, { projectId: null }, db()));
    await projects.trashProject("ui", home.id, {}, db());
    await emptyTrash();
    expect(await refusal(changeId)).toBe("project_gone");
  });

  it.each([
    ["was deleted for good", "parent_gone", async (parent: string) => {
      await tasks.trashTask("ui", parent, {}, db());
      await emptyTrash();
    }],
    ["is in the trash", "parent_in_trash", async (parent: string) => {
      await tasks.trashTask("ui", parent, {}, db());
    }],
    ["is a subtask by now", "parent_is_subtask", async (parent: string) => {
      await tasks.moveTask("ui", parent, { parentId: (await task()).id }, db());
    }],
    ["is completed", "parent_completed", async (parent: string) => {
      await tasks.completeTask("ui", parent, {}, db());
    }],
  ])("refuses to move a subtask back under a parent that %s", async (_, reason, later) => {
    const parent = await task();
    const sub = await task({ parentId: parent.id });
    const { changeId } = await done(tasks.moveTask("ui", sub.id, { parentId: null }, db()));
    await later(parent.id);
    expect(await refusal(changeId)).toBe(reason);
  });

  it("refuses to move a subtask back under a parent that is in another project", async () => {
    const parent = await task();
    const sub = await task({ parentId: parent.id });
    const { changeId } = await done(tasks.moveTask("ui", sub.id, { parentId: null }, db()));
    await tasks.moveTask("ui", parent.id, { projectId: (await project()).id }, db());
    expect(await refusal(changeId)).toBe("project_differs_from_parent");
  });

  it("refuses to make a task a subtask again that has subtasks by now", async () => {
    const parent = await task();
    const sub = await task({ parentId: parent.id });
    const { changeId } = await done(tasks.moveTask("ui", sub.id, { parentId: null }, db()));
    await task({ parentId: sub.id });
    expect(await refusal(changeId)).toBe("has_subtasks");
  });

  it("makes a trashed subtask a normal task when its parent becomes a subtask again", async () => {
    const parent = await task();
    const sub = await task({ parentId: parent.id });
    const { changeId } = await done(tasks.moveTask("ui", sub.id, { parentId: null }, db()));
    const child = await task({ parentId: sub.id });
    await tasks.trashTask("ui", child.id, {}, db());
    await undone(changeId);
    expect(await getTask(sub.id)).toMatchObject({ parentId: parent.id });
    expect(await getTask(child.id)).toMatchObject({ parentId: null });
  });

  it("takes new subtasks along when their parent goes back into its project", async () => {
    const home = await project();
    const one = await task();
    const { changeId } = await done(tasks.moveTask("ui", one.id, { projectId: home.id }, db()));
    const sub = await task({ parentId: one.id });
    const gone = await task({ parentId: one.id });
    await tasks.trashTask("ui", gone.id, {}, db());
    await undone(changeId);
    expect((await getTask(sub.id)).projectId).toBeNull();
    expect((await getTask(gone.id)).projectId).toBeNull();
  });

  it("refuses to complete a task again that has a new open subtask", async () => {
    const parent = await task();
    await tasks.completeTask("ui", parent.id, {}, db());
    const { changeId } = await done(tasks.reopenTask("ui", parent.id, {}, db()));
    await task({ parentId: parent.id });
    expect(await refusal(changeId)).toBe("open_subtask");
  });

  it("refuses to reopen a subtask alone under a parent that was completed since", async () => {
    const parent = await task();
    const sub = await task({ parentId: parent.id });
    const { changeId } = await done(tasks.completeTask("ui", sub.id, {}, db()));
    await tasks.completeTask("ui", parent.id, {}, db());
    expect(await refusal(changeId)).toBe("parent_completed");
  });

  it("refuses to trash a restored task again that has new subtasks", async () => {
    const one = await task();
    await tasks.trashTask("ui", one.id, {}, db());
    const { changeId } = await done(tasks.restoreTask("ui", one.id, {}, db()));
    await task({ parentId: one.id });
    expect(await refusal(changeId)).toBe("has_subtasks");
  });

  it("refuses to trash a restored project again that has new tasks", async () => {
    const home = await project();
    await projects.trashProject("ui", home.id, {}, db());
    const { changeId } = await done(projects.restoreProject("ui", home.id, {}, db()));
    await task({ projectId: home.id });
    expect(await refusal(changeId)).toBe("project_not_empty");
  });

  it("refuses to put a task back into a trash group that is restored", async () => {
    const parent = await task();
    const sub = await task({ parentId: parent.id });
    await tasks.trashTask("ui", parent.id, {}, db());
    const { changeId } = await done(tasks.restoreTask("ui", sub.id, {}, db()));
    await tasks.restoreTask("ui", parent.id, {}, db());
    expect(await refusal(changeId)).toBe("trash_group_changed");
  });

  it("refuses to remove a due date under a time that was added since", async () => {
    const one = await task();
    const { changeId } = await done(tasks.updateTask("ui", one.id, { dueDate: "2027-01-01" }, db()));
    await tasks.updateTask("ui", one.id, { dueTime: "10:00" }, db());
    expect(await refusal(changeId)).toBe("due_time_without_date");
  });
});

describe("tags", () => {
  it("come back with their name, creation time and assignments", async () => {
    const f = await family();
    const before = (await getTag(f.label))!;
    await tasks.trashTask("ui", f.one, {}, db());
    const { changeId } = await done(tags.deleteTag("ui", f.label, {}, db()));
    await undone(changeId);
    expect(await getTag(f.label)).toMatchObject({
      name: "label",
      createdAt: new Date(before.createdAt.getTime()),
      version: before.version + 1,
    });
    expect((await getTask(f.parent)).tagIds).toEqual([f.label]);
    expect((await getTask(f.one)).tagIds).toEqual([f.label]);
  });

  it("do not come back while another tag has the name", async () => {
    const f = await family();
    const { changeId } = await done(tags.deleteTag("ui", f.label, {}, db()));
    await tag("LABEL");
    expect(await refusal(changeId)).toBe("tag_name_taken");
  });

  it("do not get their old name back while another tag has it", async () => {
    const old = await tag("old");
    const { changeId } = await done(tags.renameTag("ui", old.id, { name: "new" }, db()));
    await tag("Old");
    expect(await refusal(changeId)).toBe("tag_name_taken");
  });

  it("that are deleted stop undoing what refers to them", async () => {
    const label = await tag("label");
    const one = await task({ tagIds: [label.id] });
    const assigned = await done(tags.assignTags("ui", one.id, { tagIds: [] }, db()));
    const renamed = await done(tags.renameTag("ui", label.id, { name: "x" }, db()));
    await tags.deleteTag("ui", label.id, {}, db());
    expect(await refusal(assigned.changeId)).toBe("tag_deleted");
    expect(await refusal(renamed.changeId)).toBe("tag_deleted");
  });
});

describe("deleting for good", () => {
  it("cannot be undone, and no change of a deleted item either", async () => {
    const one = await task({ title: "One" });
    const two = await task({ title: "Two" });
    const sub = await task({ parentId: two.id });
    await tasks.trashTask("ui", sub.id, {}, db());
    const made = await done<{ id: string }>(tasks.createTask("ui", { title: "Three" }, db()));
    const completed = await done(tasks.completeTask("ui", one.id, {}, db()));
    await tasks.trashTask("ui", one.id, {}, db());
    await tasks.trashTask("ui", two.id, {}, db());
    const mark = value(await trash.listTrash("ui", {}, db())).entries.find(
      (entry) => entry.id === two.id,
    )!.mark;
    // With a row of the subtask that stays, next to the blank ones.
    const deleted = await done(trash.deleteTaskForGood("ui", two.id, { mark }, db()));
    const emptied = await emptyTrash();

    for (const changeId of [deleted.changeId, emptied.changeId, completed.changeId]) {
      expect(await refusal(changeId)).toBe("deleted_for_good");
    }
    await undone(made.changeId);
  });
});

describe("the order of a list", () => {
  const order = async () =>
    (await h.query<{ title: string }>(
      "select title from tasks where deleted_at is null and parent_id is null order by position, id",
    )).map((row) => row.title);
  async function three() {
    return [await task({ title: "a" }), await task({ title: "b" }), await task({ title: "c" })] as const;
  }

  it("is restored, and a later reordering is no conflict", async () => {
    const [a, , c] = await three();
    const { changeId } = await done(tasks.moveTask("ui", c.id, { after: null }, db()));
    await tasks.moveTask("ui", c.id, { after: a.id }, db());
    await undone(changeId);
    expect(await order()).toEqual(["a", "b", "c"]);
  });

  it("gets the next free place if the former one is taken", async () => {
    const [, b, c] = await three();
    const { changeId } = await done(tasks.moveTask("ui", c.id, { after: null }, db()));
    await h.query(`update tasks set position = 3 where id = '${b.id}'`);
    await undone(changeId);
    expect(await order()).toEqual(["a", "b", "c"]);
    expect((await getTask(c.id)).position).not.toBe("3");
  });

  it("stays as it is if the task was moved to another list since", async () => {
    const [, , c] = await three();
    const { changeId } = await done(tasks.moveTask("ui", c.id, { after: null }, db()));
    await tasks.moveTask("ui", c.id, { projectId: (await project()).id }, db());
    const rows = await auditCount();
    expect(await undo(changeId)).toEqual({ status: "ok", value: { undone: changeId }, changeId: null });
    expect(await auditCount()).toBe(rows);
  });
});

describe("undoing twice", () => {
  it("does nothing the second time and says so", async () => {
    const one = await task();
    const { changeId } = await done(tasks.completeTask("ui", one.id, {}, db()));
    const first = await undone(changeId);
    expect(await rejected(changeId)).toEqual({
      status: "refused",
      reason: "already_undone",
      undoneBy: first.changeId,
    });
  });

  it("also with two requests at the same time", async () => {
    const f = await family();
    const { changeId } = await done(tasks.completeTask("ui", f.parent, {}, db()));
    const rows = await auditCount();
    const results = await Promise.all([undo(changeId), undo(changeId)]);
    expect(results.map((result) => result.status).sort()).toEqual(["ok", "refused"]);
    expect(await auditCount()).toBe(rows + 3);
  });

  it("is possible again after the undo was undone", async () => {
    const one = await task();
    const { changeId } = await done(tasks.completeTask("ui", one.id, {}, db()));
    const first = await undone(changeId);
    const redo = await undone(first.changeId);
    expect(await refusal(first.changeId)).toBe("already_undone");
    const again = await undone(changeId);
    expect((await getTask(one.id)).status).toBe("open");
    expect(await rejected(changeId)).toMatchObject({ undoneBy: again.changeId });
    // The redo of the first round stays a change that can be undone by itself.
    expect(redo.changeId).not.toBe(again.changeId);
  });
});

describe("changes of several kinds", () => {
  // As a repeating task will do it: one change that completes and creates.
  it("reopens a completed task and trashes what its completion created", async () => {
    const one = await task({ title: "Repeat" });
    const next = await done<string>(
      runChange("ui", db(), async (change) => {
        await change.update("complete", "task", [one.id], {
          status: "completed",
          completedAt: change.now,
        });
        return ok(await change.insert("task", { title: "Repeat", position: "9" }));
      }),
    );
    await undone(next.changeId);
    expect((await getTask(one.id)).status).toBe("open");
    expect(await trashed(next.value)).toBe(true);
  });

  it("puts items that were created together into the trash as one group", async () => {
    const made = await done<string[]>(
      runChange("ui", db(), async (change) => {
        const home = await change.insert("project", { name: "P", color: "#000000", position: "1" });
        const parent = await change.insert("task", { title: "a", projectId: home, position: "1" });
        const sub = await change.insert("task", { title: "b", projectId: home, parentId: parent, position: "1" });
        return ok([home, parent, sub]);
      }),
    );
    await undone(made.changeId);
    const [home, parent, sub] = made.value as [string, string, string];
    expect(await getTask(parent)).toMatchObject({ trashedWith: home });
    expect(await getTask(sub)).toMatchObject({ trashedWith: parent });
  });

  it("reads a column that an older row lacks as null", async () => {
    const one = await task();
    const made = await done<{ id: string }>(tasks.createTask("ui", { title: "New" }, db()));
    const { changeId } = await done(tasks.updateTask("ui", one.id, { title: "B" }, db()));
    await h.query(
      "update audit_log set before = before - 'estimateMinutes', after = after - 'estimateMinutes'",
    );
    await undone(changeId);
    await undone(made.changeId);
  });
});

// Random actions of the services, then all of them undone, the newest first.
describe("a random sequence of actions", () => {
  function random(seed: number) {
    return () => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed / 2_147_483_647;
    };
  }

  async function act(next: () => number, step: number): Promise<{ status: string }> {
    const ids = async (sql: string) =>
      (await h.query<{ id: string }>(`${sql} order by title_or_name, id`)).map((row) => row.id);
    const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
    const liveTasks = await ids("select id, title as title_or_name from tasks where deleted_at is null");
    const trashedTasks = await ids("select id, title as title_or_name from tasks where deleted_at is not null");
    const liveProjects = await ids("select id, name as title_or_name from projects where deleted_at is null");
    const trashedProjects = await ids("select id, name as title_or_name from projects where deleted_at is not null");
    const labels = await ids("select id, name as title_or_name from tags");
    const some = () => labels.filter(() => next() < 0.4);
    const task = pick(liveTasks);
    const home = pick([...liveProjects, null]);

    const options = [
      () => tasks.createTask("ui", { title: `t${step}`, projectId: home, tagIds: some() }, db()),
      () => tasks.createTask("ui", { title: `s${step}`, parentId: task }, db()),
      () => tasks.createTask("ui", { title: `r${step}`, dueDate: "2027-03-28", recurrenceRule: "FREQ=DAILY", tagNames: [`n${step}`], subtasks: [{ title: `p${step}` }] }, db()),
      () => tasks.updateTask("ui", task, { dueDate: "2027-03-28", recurrenceRule: pick([null, "FREQ=WEEKLY", "FREQ=DAILY"]) }, db()),
      () => tasks.completeTask("ui", task, {}, db()),
      () => tasks.completeTask("ui", task, {}, db()),
      () => tasks.updateTask("ui", task, { title: `u${step}`, priority: pick(["low", "high"]), dueDate: pick([null, "2027-03-28"]) }, db()),
      () => tasks.completeTask("ui", task, {}, db()),
      () => tasks.reopenTask("ui", task, {}, db()),
      () => tasks.moveTask("ui", task, { projectId: home }, db()),
      () => tasks.moveTask("ui", task, { parentId: pick([...liveTasks, null]) }, db()),
      () => tasks.moveTask("ui", task, { after: null }, db()),
      () => tasks.trashTask("ui", task, {}, db()),
      () => tasks.restoreTask("ui", pick(trashedTasks), {}, db()),
      () => projects.createProject("ui", { name: `p${step}` }, db()),
      () => projects.updateProject("ui", pick(liveProjects), { name: `q${step}` }, db()),
      () => projects.moveProject("ui", pick(liveProjects), { after: null }, db()),
      () => projects.archiveProject("ui", pick(liveProjects), {}, db()),
      () => projects.unarchiveProject("ui", pick(liveProjects), {}, db()),
      () => projects.trashProject("ui", pick(liveProjects), {}, db()),
      () => projects.restoreProject("ui", pick(trashedProjects), {}, db()),
      () => tags.createTag("ui", { name: `g${step}` }, db()),
      () => tags.renameTag("ui", pick(labels), { name: `h${step}` }, db()),
      () => tags.deleteTag("ui", pick(labels), {}, db()),
      () => tags.assignTags("ui", task, { tagIds: some() }, db()),
    ];
    return pick(options)();
  }

  /** The items, and the order of the lists of those that are not in the trash. */
  async function view() {
    const items = await content();
    const lists = await h.query(
      `select id, row_number() over (partition by parent_id, project_id order by position, id) as place
       from tasks where deleted_at is null
       union all
       select id, row_number() over (order by position, id) from projects where deleted_at is null
       order by id`,
    );
    for (const item of Object.values(items)) delete item.position;
    return { items, lists };
  }

  it.each([1, 7, 42, 1234, 99_991, 31_337])("ends in the initial content (seed %i)", async (seed) => {
    const next = random(seed);
    await family();
    await task({ title: "Loose" });
    const start = await view();

    const changes: string[] = [];
    for (let step = 0; step < 120; step++) {
      const result = (await act(next, step)) as { status: string; changeId?: string | null };
      if (result.status === "ok" && result.changeId) changes.push(result.changeId);
    }
    expect(changes.length).toBeGreaterThan(40);

    for (const changeId of changes.reverse()) {
      const result = await undo(changeId);
      expect(result, changeId).toMatchObject({ status: "ok" });
    }

    const end = await view();
    // What was created is in the trash, or gone for a tag. Everything else is as before.
    const kept = Object.fromEntries(Object.keys(start.items).map((id) => [id, end.items[id]]));
    expect(kept).toEqual(start.items);
    expect(end.lists).toEqual(start.lists);
    for (const [id, item] of Object.entries(end.items)) {
      if (!(id in start.items)) expect(item.deletedAt, String(item.title ?? item.name)).toBeTruthy();
    }
  });
});
