import { describe, expect, it } from "vitest";

import {
  addTag,
  changedValues,
  checkDraft,
  createInput,
  emptyDraft,
  isChanged,
  isOwnChange,
  rebase,
  resolveTags,
  settle,
  tagInput,
  type Draft,
} from "./draft";
import {
  applyChange,
  emptyStore,
  findTask,
  followTask,
  merge,
  moveTarget,
  placeAfter,
  view,
} from "./state";
import { ownVersions } from "@/components/changes/own-versions";
import type { Meta, ProjectView, Snapshot, State, TaskView } from "./types";

const task = (id: string, more: Partial<TaskView> = {}): TaskView => ({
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
  createdAt: "2030-01-01T00:00:00.000Z",
  version: 1,
  ...more,
});

const project = (id: string, more: Partial<ProjectView> = {}): ProjectView => ({
  id,
  name: id,
  color: "#64748b",
  position: 1,
  archived: false,
  version: 1,
  openCount: 0,
  taskCount: 0,
  ...more,
});

const subtask = (id: string, parentId: string, more: Partial<TaskView> = {}) =>
  task(id, { parentId, ...more });

const meta: Meta = {
  projects: [project("p", { openCount: 1, taskCount: 1 }), project("q")],
  tags: [{ id: "t1", name: "Home", version: 1, taskCount: 0 }],
  inboxOpen: 3,
  timeZone: "Europe/Berlin",
};

const state: State = {
  meta,
  lists: {
    inbox: {
      open: [
        task("a", {
          subtasks: [subtask("a1", "a", { position: 1 }), subtask("a2", "a", { position: 2 })],
        }),
        task("b", { position: 2 }),
        task("c", { position: 3 }),
      ],
      completed: [task("d", { status: "completed", position: 0 })],
      completedTotal: 1,
    },
    p: {
      open: [task("e", { projectId: "p" })],
      completed: [],
      completedTotal: 0,
    },
  },
};
const ids = (list: TaskView[]) => list.map((item) => item.id);
const inbox = (result: State) => result.lists.inbox!;
const counts = (result: State) => [
  result.meta.inboxOpen,
  ...result.meta.projects.map((item) => [item.openCount, item.taskCount]),
];

describe("applyChange", () => {
  it("adds a new task at the end of its list and counts it", () => {
    const result = applyChange(state, { type: "create", task: task("f", { position: 9 }) });

    expect(ids(inbox(result).open)).toEqual(["a", "b", "c", "f"]);
    expect(result.meta.inboxOpen).toBe(4);
  });

  it("counts a new task of a list that is not loaded", () => {
    const result = applyChange(state, {
      type: "create",
      task: task("f", { projectId: "q", subtasks: [subtask("f1", "f", { projectId: "q" })] }),
    });

    expect(result.meta.projects[1]).toMatchObject({ openCount: 1, taskCount: 2 });
  });

  it("edits a task where it is", () => {
    const result = applyChange(state, { type: "update", id: "d", values: { title: "new" } });

    expect(inbox(result).completed[0]).toMatchObject({ title: "new", status: "completed" });
  });

  it("moves a task with its subtasks to the list of its new project", () => {
    const result = applyChange(state, { type: "update", id: "a", values: { projectId: "p" } });

    expect(ids(inbox(result).open)).toEqual(["b", "c"]);
    const moved = result.lists.p!.open.find((item) => item.id === "a")!;
    expect(moved.subtasks.map((item) => item.projectId)).toEqual(["p", "p"]);
    expect(counts(result)).toEqual([2, [2, 4], [0, 0]]);
  });

  it("takes a task out of the list when it moves to one that is not loaded", () => {
    const result = applyChange(state, { type: "update", id: "e", values: { projectId: "q" } });

    expect(result.lists.p!.open).toEqual([]);
    expect(counts(result)).toEqual([3, [0, 0], [1, 1]]);
  });

  it("completes a task with its open subtasks", () => {
    const result = applyChange(state, { type: "complete", id: "a" });

    expect(ids(inbox(result).open)).toEqual(["b", "c"]);
    expect(ids(inbox(result).completed)).toEqual(["a", "d"]);
    expect(inbox(result).completed[0]!.subtasks.map((item) => item.status)).toEqual([
      "completed",
      "completed",
    ]);
    expect(inbox(result).completedTotal).toBe(2);
    expect(result.meta.inboxOpen).toBe(2);
  });

  it("reopens the task of a reopened subtask, at its place", () => {
    const completed = applyChange(state, { type: "complete", id: "a" });

    const result = applyChange(completed, { type: "reopen", id: "a1" });

    expect(ids(inbox(result).open)).toEqual(["a", "b", "c"]);
    expect(inbox(result).open[0]!.subtasks.map((item) => item.status)).toEqual([
      "open",
      "completed",
    ]);
    expect(inbox(result).completedTotal).toBe(1);
    expect(result.meta.inboxOpen).toBe(3);
  });

  it("does not complete the task with its last open subtask", () => {
    const one = applyChange(state, { type: "complete", id: "a1" });
    const both = applyChange(one, { type: "complete", id: "a2" });

    expect(inbox(both).open[0]!.status).toBe("open");
  });

  it("reopens a completed task when a subtask is added", () => {
    const completed = applyChange(state, { type: "complete", id: "a" });

    const result = applyChange(completed, { type: "create", task: subtask("a3", "a") });

    expect(inbox(result).open[0]).toMatchObject({ id: "a", status: "open" });
    expect(inbox(result).open[0]!.subtasks).toHaveLength(3);
  });

  it("removes a trashed task or subtask and counts", () => {
    expect(inbox(applyChange(state, { type: "trash", id: "d" }))).toMatchObject({
      completed: [],
      completedTotal: 0,
    });
    const without = applyChange(state, { type: "trash", id: "a1" });
    expect(ids(findTask(without.lists, "a")!.task.subtasks)).toEqual(["a2"]);
  });

  it.each([
    ["tasks", "c", null, ["c", "a", "b"]],
    ["tasks", "a", "c", ["b", "c", "a"]],
  ])("reorders %s: %s after %s", (_, id, after, expected) => {
    const result = applyChange(state, { type: "reorder", id, after });

    expect(ids(inbox(result).open)).toEqual(expected);
  });

  it("reorders subtasks within their task", () => {
    const result = applyChange(state, { type: "reorder", id: "a2", after: null });

    expect(ids(inbox(result).open[0]!.subtasks)).toEqual(["a2", "a1"]);
  });

  it("reorders, renames and removes projects", () => {
    const ordered = applyChange(state, { type: "project-reorder", id: "q", after: null });
    expect(ordered.meta.projects.map((item) => item.id)).toEqual(["q", "p"]);
    const renamed = applyChange(state, {
      type: "project-update",
      id: "p",
      values: { name: "new" },
    });
    expect(renamed.meta.projects[0]!.name).toBe("new");
    const removed = applyChange(state, { type: "project-trash", id: "p" });
    expect(removed.meta.projects).toHaveLength(1);
  });

  it.each([
    { type: "complete", id: "d" },
    { type: "reopen", id: "a" },
    { type: "trash", id: "unknown" },
    { type: "create", task: task("a") },
    { type: "reorder", id: "a", after: "unknown" },
    { type: "create", task: subtask("a1", "a") },
  ] as const)("changes nothing for $type", (change) => {
    expect(applyChange(state, change)).toEqual(state);
  });
});

describe("order", () => {
  it("names the sibling for one step up or down", () => {
    const list = ["a", "b", "c"];

    expect(moveTarget(list, 1, -1)).toBeNull();
    expect(moveTarget(list, 2, -1)).toBe("a");
    expect(moveTarget(list, 0, 1)).toBe("b");
  });

  it("leaves a list as it is without the item or the sibling", () => {
    const list = [{ id: "a" }, { id: "b" }];

    expect(placeAfter(list, "x", null)).toBe(list);
    expect(placeAfter(list, "a", "x")).toBe(list);
  });
});

describe("snapshots", () => {
  const snapshot = (readAt: number, title: string): Snapshot => ({
    readAt,
    meta,
    lists: { inbox: { open: [task(title)], completed: [], completedTotal: 0 } },
  });

  it("replace only what is older, part by part", () => {
    const store = merge(emptyStore, snapshot(5, "new"));
    const other: Snapshot = { readAt: 3, meta, lists: { p: state.lists.p! } };

    const result = merge(store, other);

    expect(result.meta!.readAt).toBe(5);
    expect(result.lists.p!.readAt).toBe(3);
    expect(merge(result, snapshot(4, "old")).lists.inbox!.open[0]!.id).toBe("new");
  });

  it("apply the pending changes on top of the newest", () => {
    const result = view(merge(emptyStore, snapshot(5, "newer")), snapshot(1, "rendered"), [
      { type: "complete", id: "newer" },
    ]);

    expect(ids(inbox(result).completed)).toEqual(["newer"]);
  });
});

describe("ownVersions", () => {
  it("follows the changes of this page", () => {
    const versions = ownVersions();
    versions.record("a", 1, 2);
    // Two counts in one change, such as a move with new tags.
    versions.record("a", 2, 4);

    expect(versions.latest("a", 1)).toBe(4);
    expect(versions.latest("b", 1)).toBe(1);
  });

  it("stops at a change from elsewhere, so that it conflicts", () => {
    const versions = ownVersions();
    // Version 2 was made elsewhere, this page made 3.
    versions.record("a", 2, 3);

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
    expect(createInput(draft({}), [])).toMatchObject({ dueDate: null, dueTime: null });
  });

  it("has only what changed", () => {
    const from = draft({ dueDate: "2030-01-02", dueTime: "10:30" });

    expect(changedValues(from, { ...from, notes: "new" }).input).toEqual({ notes: "new" });
    expect(changedValues(from, { ...from, dueDate: "", dueTime: "" }).input).toEqual({
      dueDate: null,
      dueTime: null,
    });
  });
});

describe("input after an attempt without answer", () => {
  it("has a field that was changed back since", () => {
    const from = draft({ notes: "old" });
    const lost = [{ ...from, notes: "sent" }];

    expect(changedValues(from, from, lost).input).toEqual({ notes: "old" });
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

describe("tags of a draft", () => {
  const known = [{ id: "t1", name: "Straße", version: 1, taskCount: 0 }];

  it("takes the existing tag for the same name in another case", () => {
    expect(addTag([], "  STRASSE ", known)).toEqual(["t1"]);
    expect(addTag(["t1"], "straße", known)).toEqual(["t1"]);
    expect(addTag(["new:Garten"], "garten", known)).toEqual(["new:Garten"]);
    expect(addTag([], "   ", known)).toEqual([]);
  });

  it("sends IDs and names apart, without deleted tags", () => {
    expect(tagInput(["gone", "new:Neu", "t1"], known)).toEqual({
      tagIds: ["t1"],
      tagNames: ["Neu"],
    });
  });

  it("gives a new tag its ID once it exists", () => {
    expect(resolveTags(["new:straße"], known)).toEqual(["t1"]);
    const from = draft({});
    const sent = [draft({ tags: ["new:Straße"] })];
    expect(isOwnChange(from, sent, draft({ tags: ["t1"] }), known)).toBe(true);
  });

  it("takes what is still typed along when saving", () => {
    let next = 0;
    const typed = draft({ tagText: "Straße", subtaskText: " Last one " });

    expect(settle(typed, known, () => `id${++next}`)).toMatchObject({
      tags: ["t1"],
      tagText: "",
      subtasks: [{ id: "id1", title: "Last one" }],
      subtaskText: "",
    });
    expect(isChanged(draft({}), typed)).toBe(true);
  });

  it.each([
    [{ tags: [`new:${"x".repeat(51)}`] }, { tags: "tagTooLong" }],
    [{ tags: Array.from({ length: 51 }, (_, i) => `new:${i}`) }, { tags: "tooManyTags" }],
    [{ subtasks: [{ id: "0198a000-0000-7000-8000-000000000001", title: "x".repeat(501) }] }, { subtasks: "subtaskTooLong" }],
  ])("names what is wrong with %#", (values, errors) => {
    expect(checkDraft(draft(values))).toEqual(errors);
  });
});

describe("a task that no list has", () => {
  const old = task("old", { status: "completed", subtasks: [subtask("part", "old")] });

  it("follows changes of it and of its subtasks, and keeps the subtasks", () => {
    const renamed = followTask(old, { type: "update", id: "old", values: { title: "New" } });
    expect(renamed.title).toBe("New");
    expect(renamed.subtasks.map((one) => one.id)).toEqual(["part"]);
    const done = followTask(old, { type: "complete", id: "part" });
    expect(done.subtasks[0]!.status).toBe("completed");
  });

  it("stays as it was if the change takes it out or is about something else", () => {
    expect(followTask(old, { type: "trash", id: "old" })).toBe(old);
    expect(followTask(old, { type: "complete", id: "other" }).subtasks).toEqual(old.subtasks);
  });
});

describe("the estimate of the draft", () => {
  it("is sent as a number, only if one is typed, and checked", () => {
    expect(createInput(draft({ title: "a" }), [])).not.toHaveProperty("estimateMinutes");
    const typed = draft({ title: "a", estimateMinutes: " 45 " });
    expect(createInput(typed, [])).toMatchObject({ estimateMinutes: 45 });
    const from = draft({ title: "a", estimateMinutes: "45" });
    expect(changedValues(from, { ...from, estimateMinutes: "" }).input).toEqual({
      estimateMinutes: null,
    });
    for (const estimateMinutes of ["0", "10001", "1.5", "-2", "zehn"]) {
      expect(checkDraft(draft({ title: "a", estimateMinutes }))).toEqual({
        estimateMinutes: "invalidEstimate",
      });
    }
  });
});
