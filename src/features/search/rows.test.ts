import { describe, expect, it } from "vitest";

import { affectedBy, append, applyRecheck, applyToRows, hasMore, occurrenceRows, toRow } from "./rows";
import type { RecheckReply, TaskHit } from "./types";

const hit = (id: string, values: Partial<TaskHit> = {}): TaskHit => ({
  id,
  title: id,
  status: "open",
  priority: "none",
  dueDate: null,
  dueTime: null,
  recurrenceRule: null,
  recurrenceStart: null,
  projectId: null,
  parent: null,
  tagIds: [],
  overdue: false,
  version: 1,
  ...values,
});
const rows = [
  toRow(hit("parent")),
  toRow(hit("child", { parent: { id: "parent", title: "parent" } })),
  toRow(hit("other", { projectId: "home", tagIds: ["red"] })),
];
const statuses = (result: typeof rows) => result.map((row) => row.hit.status);

describe("rows of the results", () => {
  it("completes subtasks with their parent, and reopens a parent with its subtask", () => {
    const done = applyToRows(rows, { type: "complete", id: "parent" });
    expect(statuses(done)).toEqual(["completed", "completed", "open"]);
    expect(statuses(applyToRows(done, { type: "reopen", id: "child" }))).toEqual([
      "open",
      "open",
      "open",
    ]);
  });

  it("keeps trashed rows, marked", () => {
    const after = applyToRows(rows, { type: "trash", id: "parent" });
    expect(after.map((row) => row.gone)).toEqual([true, true, false]);
    expect(applyToRows(rows, { type: "project-trash", id: "home" }).at(-1)!.gone).toBe(true);
  });

  it("knows what a change can touch", () => {
    expect(affectedBy(rows, { type: "complete", id: "parent" })).toEqual(["parent", "child"]);
    expect(affectedBy(rows, { type: "reopen", id: "child" })).toEqual(["child", "parent"]);
    expect(affectedBy(rows, { type: "tag-delete", id: "red" })).toEqual(["other"]);
    expect(affectedBy(rows, { type: "project-reorder", id: "home", after: null })).toEqual([]);
  });

  it("takes what the server says, and keeps every row in its place", () => {
    const reply = {
      items: [hit("parent", { status: "completed" }), hit("child")],
      matching: ["child"],
    } as RecheckReply;
    const after = applyRecheck(rows, ["parent", "child", "other"], reply);
    expect(after.map((row) => [row.hit.id, row.matches, row.gone])).toEqual([
      ["parent", false, false],
      ["child", true, false],
      ["other", false, true],
    ]);
  });

  it("finds the next occurrence of an answer on screen, with its subtasks", () => {
    expect(occurrenceRows(rows, "parent")).toEqual(["parent", "child"]);
    expect(occurrenceRows(rows, "elsewhere")).toEqual([]);
    expect(occurrenceRows(rows, undefined)).toEqual([]);
  });

  it("knows that there is more to load than the rows that still match", () => {
    expect(hasMore(rows, 3)).toBe(false);
    expect(hasMore(rows, 4)).toBe(true);
    // One was completed, and its next occurrence counts instead.
    const [first, ...others] = rows;
    expect(hasMore([{ ...first!, matches: false }, ...others], 3)).toBe(true);
  });

  it("adds a page without duplicates", () => {
    const after = append(rows, [hit("other", { title: "new name" }), hit("fourth")]);
    expect(after.map((row) => row.hit.title)).toEqual(["parent", "child", "new name", "fourth"]);
  });
});
