import { describe, expect, it } from "vitest";

import {
  changedValues,
  checkDraft,
  createInput,
  emptyDraft,
  isOwnChange,
  rebase,
  type Draft,
} from "./draft";
import { applyChange } from "./list-changes";
import { ownVersions } from "./own-versions";
import type { TaskLists, TaskView } from "./types";

const task = (id: string, more: Partial<TaskView> = {}): TaskView => ({
  id,
  title: id,
  notes: "",
  priority: "none",
  status: "open",
  dueDate: null,
  dueTime: null,
  position: 1,
  version: 1,
  ...more,
});

const lists: TaskLists = {
  open: [task("a"), task("b", { position: 2 }), task("c", { position: 3 })],
  completed: [task("d", { status: "completed", position: 0 })],
  completedTotal: 1,
};
const ids = (list: TaskView[]) => list.map((item) => item.id);

describe("applyChange", () => {
  it("adds a new task at the end", () => {
    expect(ids(applyChange(lists, { type: "create", task: task("e") }).open)).toEqual([
      "a",
      "b",
      "c",
      "e",
    ]);
  });

  it("edits a task where it is", () => {
    const result = applyChange(lists, { type: "update", id: "d", values: { title: "new" } });

    expect(result.completed[0]).toMatchObject({ title: "new", status: "completed" });
  });

  it("puts a completed task first among the completed ones", () => {
    const result = applyChange(lists, { type: "complete", id: "b" });

    expect(ids(result.open)).toEqual(["a", "c"]);
    expect(ids(result.completed)).toEqual(["b", "d"]);
    expect(result.completedTotal).toBe(2);
  });

  it("puts a reopened task back in its place", () => {
    const completed = applyChange(lists, { type: "complete", id: "b" });

    const result = applyChange(completed, { type: "reopen", id: "b" });

    expect(ids(result.open)).toEqual(["a", "b", "c"]);
    expect(result.completedTotal).toBe(1);
  });

  it("removes a trashed task and counts", () => {
    expect(applyChange(lists, { type: "trash", id: "d" })).toMatchObject({
      completed: [],
      completedTotal: 0,
    });
  });

  it.each([
    { type: "complete", id: "d" },
    { type: "reopen", id: "a" },
    { type: "trash", id: "unknown" },
  ] as const)("changes nothing for $type of $id", (change) => {
    expect(applyChange(lists, change)).toEqual(lists);
  });
});

describe("ownVersions", () => {
  it("follows the changes of this page", () => {
    const versions = ownVersions();
    versions.record("a", 2);
    versions.record("a", 3);

    expect(versions.latest("a", 1)).toBe(3);
    expect(versions.latest("b", 1)).toBe(1);
  });

  it("stops at a change from elsewhere, so that it conflicts", () => {
    const versions = ownVersions();
    // Version 2 was made elsewhere, this page made 3.
    versions.record("a", 3);

    expect(versions.latest("a", 1)).toBe(1);
  });
});

const draft = (values: Partial<Draft>): Draft => ({ ...emptyDraft, title: "Title", ...values });

describe("checkDraft", () => {
  it("accepts a usable draft", () => {
    expect(checkDraft(draft({ dueDate: "2030-01-02", dueTime: "10:30" }))).toEqual({});
  });

  it.each([
    [{ title: "   " }, { title: "titleRequired" }],
    [{ title: "x".repeat(501) }, { title: "titleTooLong" }],
    [{ title: "a\0" }, { title: "invalidText" }],
    [{ notes: "x".repeat(20_001) }, { notes: "notesTooLong" }],
    [{ dueDate: "20300-01-02" }, { dueDate: "invalidDate" }],
    [{ dueTime: "10:30" }, { dueTime: "timeWithoutDate" }],
  ])("names what is wrong with %#", (values, errors) => {
    expect(checkDraft(draft(values))).toEqual(errors);
  });
});

describe("input for the services", () => {
  it("has no date or time as null", () => {
    expect(createInput(draft({}))).toMatchObject({ dueDate: null, dueTime: null });
  });

  it("has only what changed", () => {
    const from = draft({ dueDate: "2030-01-02", dueTime: "10:30" });

    expect(changedValues(from, { ...from, notes: "new" })).toEqual({ notes: "new" });
    expect(changedValues(from, { ...from, dueDate: "", dueTime: "" })).toEqual({
      dueDate: null,
      dueTime: null,
    });
  });
});

describe("input after an attempt without answer", () => {
  it("has a field that was changed back since", () => {
    const from = draft({ notes: "old" });
    const lost = [{ ...from, notes: "sent" }];

    expect(changedValues(from, from, lost)).toEqual({ notes: "old" });
  });
});

describe("rebase", () => {
  const from = draft({ notes: "old", priority: "low" });

  it("keeps what the user changed and takes over the rest", () => {
    const mine = { ...from, title: "Mine" };
    const current = { ...from, title: "Theirs", notes: "their notes" };

    expect(rebase(from, mine, current)).toEqual({ ...current, title: "Mine" });
  });

  it("drops a time if the date is gone", () => {
    const dated = { ...from, dueDate: "2030-01-02" };

    expect(rebase(dated, { ...dated, dueTime: "09:00" }, from).dueTime).toBe("");
  });
});

describe("isOwnChange", () => {
  const seen = draft({ notes: "old" });
  const sent = [draft({ notes: "new" }), draft({ title: "Sent twice", notes: "new" })];

  it.each([
    ["nothing arrived", seen],
    ["one attempt arrived", sent[0]!],
    ["both arrived", sent[1]!],
  ])("knows that %s", (_, current) => {
    expect(isOwnChange(seen, sent, current)).toBe(true);
  });

  it("notices a change from elsewhere", () => {
    expect(isOwnChange(seen, sent, draft({ notes: "theirs" }))).toBe(false);
    expect(isOwnChange(seen, sent, { ...sent[0]!, priority: "high" })).toBe(false);
  });

  it("needs something that was sent", () => {
    expect(isOwnChange(seen, [], seen)).toBe(false);
  });

  it("compares a new task with what was sent only", () => {
    expect(isOwnChange(null, sent, sent[0]!)).toBe(true);
    expect(isOwnChange(null, sent, seen)).toBe(false);
  });
});

describe("a new task that the server has already", () => {
  it("is not listed twice", () => {
    expect(applyChange(lists, { type: "create", task: task("a") })).toEqual(lists);
  });
});
