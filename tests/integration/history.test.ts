// Reading the history, against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listHistory } from "@/server/services/history";
import * as projects from "@/server/services/projects";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase } from "./support/services";
import { mcp, system, ui } from "./support/authors";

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
const { db, done, task, project, tag, history, entry, undone, emptyTrash } = h;

describe("the history", () => {
  it("is empty at first", async () => {
    expect(await history()).toEqual({ entries: [], nextBefore: null });
  });

  it("has one entry for each change, the newest first", async () => {
    const made = await done<{ id: string }>(tasks.createTask(ui, { title: "A" }, db()));
    const tokenId = "0198a000-0000-7000-8000-000000000001";
    const completed = await done(
      tasks.completeTask(mcp(tokenId), made.value.id, {}, db()),
    );

    const { entries } = await history();
    expect(entries).toEqual([
      {
        changeId: completed.changeId,
        actor: "mcp",
        tokenId,
        tokenName: null,
        createdAt: expect.any(Date),
        undoOf: null,
        undoneBy: null,
        undo: { possible: true },
        totalItems: 1,
        items: [
          {
            kind: "task",
            id: made.value.id,
            action: "complete",
            title: "A",
            purged: false,
            subtask: false,
            occurrence: false,
            reordered: false,
            fields: [{ field: "status", before: "open", after: "completed" }],
          },
        ],
      },
      expect.objectContaining({ changeId: made.changeId, actor: "ui", tokenId: null }),
    ]);
    // A new item shows what was chosen.
    expect(entries[1]!.items[0]!.fields).toEqual([{ field: "title", before: null, after: "A" }]);
  });

  it("names projects, parents and tags", async () => {
    const home = await project({ name: "Home" });
    const label = await tag("urgent");
    const parent = await task({ title: "Parent" });
    const one = await task({ title: "One" });
    const moved = await done(tasks.moveTask(ui, one.id, { parentId: parent.id }, db()));
    const assigned = await done(tags.assignTags(ui, one.id, { tagIds: [label.id] }, db()));
    const homed = await done(tasks.moveTask(ui, parent.id, { projectId: home.id }, db()));

    const fields = async (changeId: string) => (await entry(changeId)).items[0]!.fields;
    expect(await fields(moved.changeId)).toEqual([
      { field: "parentId", before: null, after: { id: parent.id, name: "Parent" } },
    ]);
    expect(await fields(assigned.changeId)).toEqual([
      { field: "tagIds", before: [], after: [{ id: label.id, name: "urgent" }] },
    ]);
    expect(await fields(homed.changeId)).toEqual([
      { field: "projectId", before: null, after: { id: home.id, name: "Home" } },
    ]);

    await tags.deleteTag(ui, label.id, {}, db());
    expect(await fields(assigned.changeId)).toEqual([
      { field: "tagIds", before: [], after: [{ id: label.id, name: null }] },
    ]);
  });

  it("shows a change of the order as a move without differences", async () => {
    await task();
    const two = await task();
    const { changeId } = await done(tasks.moveTask(ui, two.id, { after: null }, db()));
    expect((await entry(changeId)).items[0]).toMatchObject({
      action: "move",
      reordered: true,
      fields: [],
    });
  });

  it("does not show what the action already says", async () => {
    const home = await project();
    await task({ projectId: home.id });
    const trash = await done(projects.trashProject(ui, home.id, {}, db()));
    const archive = await done(projects.restoreProject(ui, home.id, {}, db()));
    for (const { changeId } of [trash, archive]) {
      expect((await entry(changeId)).items.flatMap((item) => item.fields)).toEqual([]);
    }
  });

  it("cuts long text short and says so", async () => {
    const one = await task();
    const notes = `${"x".repeat(499)}😀${"y".repeat(100)}`;
    const { changeId } = await done(tasks.updateTask(ui, one.id, { notes }, db()));
    expect((await entry(changeId)).items[0]!.fields).toEqual([
      { field: "notes", before: "", after: `${"x".repeat(499)}…`, truncated: true },
    ]);
  });

  it("lists a maximum of items and the total, projects first", async () => {
    const home = await project();
    for (let i = 0; i < 60; i++) await task({ projectId: home.id });
    const { changeId } = await done(projects.trashProject(ui, home.id, {}, db()));
    const found = await entry(changeId);
    expect(found.totalItems).toBe(61);
    expect(found.items).toHaveLength(50);
    expect(found.items[0]!.kind).toBe("project");
    // Too large to be checked here. Undoing checks it.
    expect(found.undo).toEqual({ possible: true });
  });

  it("shows an undo, what it undid and that this is undone", async () => {
    const one = await task();
    const completed = await done(tasks.completeTask(ui, one.id, {}, db()));
    const undoing = await undone(completed.changeId, system);

    expect(await entry(completed.changeId)).toMatchObject({
      undoOf: null,
      undoneBy: undoing.changeId,
      undo: { possible: false, reason: "already_undone" },
    });
    expect(await entry(undoing.changeId)).toMatchObject({
      actor: "system",
      undoOf: { changeId: completed.changeId, actor: "ui", createdAt: expect.any(Date) },
      undoneBy: null,
      undo: { possible: true },
    });

    const redo = await undone(undoing.changeId);
    expect(await entry(completed.changeId)).toMatchObject({
      undoneBy: null,
      // The redo wrote the same values again, so it can be undone once more.
      undo: { possible: true },
    });
    expect(await entry(undoing.changeId)).toMatchObject({ undoneBy: redo.changeId });
  });

  it("says why a change cannot be undone", async () => {
    const label = await tag("label");
    const one = await task({ title: "One" });
    const renamed = await done(tasks.updateTask(ui, one.id, { title: "B" }, db()));
    await tasks.updateTask(ui, one.id, { title: "C" }, db());
    const removed = await done(
      tags.assignTags(ui, (await task({ tagIds: [label.id] })).id, { tagIds: [] }, db()),
    );
    await tags.deleteTag(ui, label.id, {}, db());

    expect((await entry(renamed.changeId)).undo).toEqual({ possible: false, reason: "changed_since" });
    expect((await entry(removed.changeId)).undo).toEqual({ possible: false, reason: "tag_deleted" });

    await tasks.trashTask(ui, one.id, {}, db());
    const emptied = await emptyTrash();
    for (const { changeId } of [renamed, emptied]) {
      const found = await entry(changeId);
      expect(found.undo).toEqual({ possible: false, reason: "deleted_for_good" });
      expect(found.items[0]).toMatchObject({ title: null, purged: true, fields: [] });
    }
  });

  it("can be limited to one item, with the whole of each change", async () => {
    const parent = await task({ title: "Parent" });
    for (let i = 0; i < 55; i++) await task({ parentId: parent.id });
    const last = await task({ title: "Last", parentId: parent.id });
    const completed = await done(tasks.completeTask(ui, parent.id, {}, db()));
    await task({ title: "Unrelated" });

    const item = { kind: "task", id: last.id };
    const { entries, nextBefore } = await history({ item, limit: 1 });
    expect(entries).toEqual([
      expect.objectContaining({ changeId: completed.changeId, totalItems: 57 }),
    ]);
    // Listed, although the change has more items than are shown.
    expect(entries[0]!.items[0]!.id).toBe(last.id);

    const rest = await history({ item, before: nextBefore! });
    expect(rest.entries.map((found) => found.items[0]!.action)).toEqual(["create"]);
    expect(rest.nextBefore).toBeNull();
  });

  it("is read in pages, also while new changes arrive", async () => {
    const parent = await task();
    for (let i = 0; i < 4; i++) await task({ parentId: parent.id });
    // A change with several rows, so that pages have to jump over them.
    await done(tasks.completeTask(ui, parent.id, {}, db()));
    for (let i = 0; i < 3; i++) await task();
    const all = (await history({ limit: 100 })).entries.map((found) => found.changeId);
    expect(all).toHaveLength(9);

    const read: string[] = [];
    let before: number | null | undefined;
    do {
      const page = await history({ limit: 2, ...(before ? { before } : {}) });
      read.push(...page.entries.map((found) => found.changeId));
      before = page.nextBefore;
      await task({ title: "Meanwhile" });
    } while (before);
    expect(read).toEqual(all);
  });

  it.each([{ limit: 0 }, { limit: 101 }, { before: 0 }, { item: { kind: "note", id: "x" } }])(
    "refuses %j",
    async (input) => {
      expect(await listHistory(ui, input, db())).toMatchObject({
        status: "invalid",
        reason: "invalid_input",
      });
    },
  );
});
