import { describe, expect, it } from "vitest";

import {
  affectedBy,
  append,
  applyRecheck,
  applyToRows,
  hasMore,
  filtersChanged,
  moreAfterRecheck,
  occurrenceRows,
  sameEntry,
  toAsk,
  toRow,
} from "./rows";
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
  lastDate: null,
  seriesId: null,
  occurrenceDate: null,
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

describe("after a check of the rows", () => {
  it("never takes the further page away", () => {
    const [shown] = applyToRows(rows, { type: "complete", id: "other" }).slice(2);
    expect(moreAfterRecheck(true, [shown!], 1)).toBe(true);
    expect(moreAfterRecheck(false, rows, rows.length)).toBe(false);
    expect(moreAfterRecheck(false, rows, rows.length + 1)).toBe(true);
  });

  it("knows that a project or tag of the search is gone, or back", () => {
    const none = { projects: 0, tags: 0 };
    const one = { projects: 1, tags: 0 };
    expect(filtersChanged(none, none)).toBe(false);
    expect(filtersChanged(one, one)).toBe(false);
    expect(filtersChanged(one, none)).toBe(true);
    expect(filtersChanged({ projects: 0, tags: 1 }, none)).toBe(true);
    // Back again after an undo.
    expect(filtersChanged(none, one)).toBe(true);
    expect(filtersChanged(none, { projects: 0, tags: 1 })).toBe(true);
  });

  it("asks about every row after a reopening without answer, up to the limit", () => {
    expect(toAsk(rows, ["child"], false, 10)).toEqual(["child"]);
    expect(toAsk(rows, ["child"], true, 10)).toEqual(["child", "parent", "other"]);
    expect(toAsk(rows, ["child"], true, 2)).toEqual(["child", "parent"]);
  });
});

describe("going back", () => {
  it("tells a closed dialog from another search", () => {
    const shown = { query: "to=2027-01-31", mark: "a" };
    expect(sameEntry(shown, { ...shown })).toBe(true);
    expect(sameEntry(shown, { query: "", mark: "a" })).toBe(false);
    // Typing replaced an entry with the search of the one below.
    expect(sameEntry(shown, { ...shown, mark: undefined })).toBe(false);
    expect(sameEntry(null, shown)).toBe(false);
  });
});

describe("a task that was just created", () => {
  const reply = (ids: string[]) =>
    ({ items: ids.map((id) => hit(id)), matching: ids }) as unknown as RecheckReply;

  it("comes first if the search finds it", () => {
    const result = applyRecheck(rows, ["new"], reply(["new"]), new Set(["new"]));
    expect(result.map((row) => row.hit.id)).toEqual(["new", "parent", "child", "other"]);
  });

  it("is not added twice, or for another reason than that it is new", () => {
    expect(applyRecheck(rows, ["new"], reply(["new"]))).toHaveLength(3);
    expect(applyRecheck(rows, ["other"], reply(["other"]), new Set(["other"]))).toHaveLength(3);
  });
});
