// How a change looks in the list before the server has answered.
import type { TaskLists, TaskView } from "./types";

export type ListChange =
  | { type: "create"; task: TaskView }
  | { type: "update"; id: string; values: Partial<TaskView> }
  | { type: "complete"; id: string }
  | { type: "reopen"; id: string }
  | { type: "trash"; id: string };

export function applyChange(lists: TaskLists, change: ListChange): TaskLists {
  if (change.type === "create") {
    // The server may have it already, with the same ID.
    const has = [...lists.open, ...lists.completed].some((task) => task.id === change.task.id);
    return has ? lists : { ...lists, open: [...lists.open, change.task] };
  }

  const { open, completed, completedTotal } = lists;
  const task = [...open, ...completed].find((found) => found.id === change.id);
  if (!task) return lists;
  const without = (list: TaskView[]) => list.filter((other) => other !== task);

  switch (change.type) {
    case "update": {
      const replace = (list: TaskView[]) =>
        list.map((other) => (other === task ? { ...task, ...change.values } : other));
      return { open: replace(open), completed: replace(completed), completedTotal };
    }
    case "complete":
      if (task.status === "completed") return lists;
      return {
        open: without(open),
        completed: [{ ...task, status: "completed" }, ...completed],
        completedTotal: completedTotal + 1,
      };
    case "reopen":
      if (task.status === "open") return lists;
      return {
        open: [...open, { ...task, status: "open" as const }].sort(
          (a, b) => a.position - b.position,
        ),
        completed: without(completed),
        completedTotal: completedTotal - 1,
      };
    case "trash":
      return {
        open: without(open),
        completed: without(completed),
        completedTotal: completedTotal - (task.status === "completed" ? 1 : 0),
      };
  }
}
