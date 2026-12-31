// A change shows in every list that holds the task, also in the list of all tasks.
import { describe, expect, it } from "vitest";

import { applyChange, findTask, listOf, view, type Store } from "./state";
import type { ProjectView, State, TaskView } from "./types";

const project = (id: string, archived = false): ProjectView => ({
  id,
  name: id,
  color: "#64748b",
  position: 1,
  archived,
  version: 1,
  openCount: 1,
  taskCount: 1,
});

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

const list = (...open: TaskView[]) => ({ open, completed: [], completedTotal: 0 });
const inboxTask = task("a");
const gardenTask = task("g", { projectId: "garden", position: 1 });
const second = task("h", { projectId: "garden", position: 2 });

const state: State = {
  meta: {
    projects: [project("garden"), project("cellar", true)],
    tags: [],
    inboxOpen: 1,
    timeZone: "Europe/Berlin",
  },
  lists: {
    all: list(inboxTask, gardenTask, second),
    inbox: list(inboxTask),
    garden: list(gardenTask, second),
    cellar: list(),
  },
};

const ids = (state: State, key: string) => listOf(state, key).open.map(({ id }) => id);

describe("the list of all tasks", () => {
  it("follows completing, editing and trashing in a project", () => {
    const completed = applyChange(state, { type: "complete", id: "g" });
    expect(ids(completed, "all")).toEqual(["a", "h"]);
    expect(ids(completed, "garden")).toEqual(["h"]);
    for (const key of ["all", "garden"]) {
      expect(listOf(completed, key).completedTotal).toBe(1);
    }

    const renamed = applyChange(state, { type: "update", id: "a", values: { title: "New" } });
    expect(listOf(renamed, "all").open[0]!.title).toBe("New");
    expect(listOf(renamed, "inbox").open[0]!.title).toBe("New");

    const trashed = applyChange(state, { type: "trash", id: "a" });
    expect([ids(trashed, "all"), ids(trashed, "inbox")]).toEqual([["g", "h"], []]);
  });

  it("gets new tasks, but none of an archived project", () => {
    const added = applyChange(state, {
      type: "create",
      task: task("new", { projectId: "garden" }),
    });
    expect(ids(added, "all")).toContain("new");

    const archived = applyChange(state, {
      type: "create",
      task: task("old", { projectId: "cellar" }),
    });
    expect(ids(archived, "all")).not.toContain("old");
    expect(ids(archived, "cellar")).toEqual(["old"]);
  });

  it("loses a task that moves to an archived project and gets it back", () => {
    const away = applyChange(state, { type: "update", id: "g", values: { projectId: "cellar" } });
    expect(ids(away, "all")).toEqual(["a", "h"]);

    const back = applyChange(away, { type: "update", id: "g", values: { projectId: null } });
    expect(ids(back, "all")).toContain("g");
    expect(ids(back, "inbox")).toContain("g");
  });

  it("leaves the order of a project to the project", () => {
    const moved = applyChange(state, { type: "reorder", id: "h", after: null });
    expect(ids(moved, "garden")).toEqual(["h", "g"]);
    expect(ids(moved, "all")).toEqual(["a", "g", "h"]);
  });

  it("holds a task once, also when two copies disagree", () => {
    const done = { ...inboxTask, status: "completed" as const };
    const differing: State = {
      ...state,
      // Read later: completed elsewhere meanwhile.
      lists: { all: { open: [], completed: [done], completedTotal: 1 }, inbox: list(inboxTask) },
    };

    const reopened = applyChange(differing, { type: "reopen", id: "a" });

    for (const key of ["all", "inbox"]) {
      expect(ids(reopened, key)).toEqual(["a"]);
      expect(listOf(reopened, key).completed).toEqual([]);
    }
    const trashed = applyChange(differing, { type: "trash", id: "a" });
    expect([ids(trashed, "inbox"), ids(trashed, "all")]).toEqual([[], []]);
  });

  it("gives the newer copy of a task that two lists hold", () => {
    const meta = { ...state.meta, readAt: 1 };
    const store: Store = {
      meta,
      lists: {
        garden: { ...list(gardenTask), readAt: 1 },
        all: { ...list({ ...gardenTask, title: "Newer" }), readAt: 2 },
      },
    };
    expect(findTask(view(store, null, []).lists, "g")!.task.title).toBe("Newer");
  });
});
