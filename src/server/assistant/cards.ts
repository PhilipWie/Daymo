// The cards of the chat, made from the results of the tools and never from the
// text of the model. The results have passed the output schemas of the tools.
import {
  assistantLimits,
  type AssistantCard,
  type CardEntry,
  type ChangeKind,
} from "../../lib/assistant";

type Result = Record<string, unknown>;

/** A task as `taskOutput` or `entrySchema` of the tools has it. */
type Found = Omit<CardEntry, "date" | "time" | "completed" | "repeats" | "estimateMinutes"> & {
  estimateMinutes?: number | null;
  date?: string;
  dueDate?: string | null;
  shownDate?: string;
  dueTime: string | null;
  completed?: boolean;
  status?: "open" | "completed";
  repeats: boolean;
};

function entry(task: Found): CardEntry {
  // A repeating task of a search names the date that is due.
  const occurrenceDate =
    task.occurrenceDate && task.date ? task.occurrenceDate : task.repeats ? task.shownDate : undefined;
  return {
    id: task.id,
    title: task.title,
    date: task.date ?? task.shownDate ?? task.dueDate ?? null,
    time: task.dueTime,
    lastDate: task.lastDate,
    estimateMinutes: task.estimateMinutes ?? null,
    completed: task.completed ?? task.status === "completed",
    priority: task.priority,
    repeats: task.repeats,
    ...(occurrenceDate && { occurrenceDate }),
    project: task.project,
    version: task.version,
  };
}

function entries(tasks: Found[], total = tasks.length): AssistantCard {
  const shown = tasks.slice(0, assistantLimits.cardEntries);
  return { type: "entries", entries: shown.map(entry), total };
}

/** The task that a call was about, as its arguments name it. They have passed the tool. */
function targetOf(name: string, args: Result): { id: string; date?: string } | undefined {
  const ofTask =
    name === "update_task" ||
    name === "complete_task" ||
    ((name === "move_to_trash" || name === "restore_from_trash") && args.type === "task");
  const { id, occurrenceDate: date } = args;
  if (!ofTask || typeof id !== "string") return;
  return { id: id.toLowerCase(), ...(typeof date === "string" && { date }) };
}

/** What a changing tool did, if it wrote anything. */
function change(
  name: string,
  result: Result,
  changeIds: string[],
  args: Result,
): AssistantCard | undefined {
  const target = targetOf(name, args);
  const task = result.task as Found | undefined;
  const project = result.project as { id: string; name: string } | undefined;
  const of = (kind: ChangeKind, found = task && entry(task)): AssistantCard => ({
    type: "change",
    change: kind,
    changeIds,
    ...(found && { entry: found }),
    ...(project && { project: { id: project.id, name: project.name } }),
    ...(target && { target }),
  });
  switch (name) {
    case "create_task":
      return of("created");
    case "update_task":
      return of("updated");
    case "complete_task": {
      // With what `run.ts` read of the task that the date is now.
      const done = result.occurrence as
        | (Pick<Found, "id" | "version" | "lastDate" | "dueTime" | "estimateMinutes"> & {
            date: string;
          })
        | undefined;
      if (!done || !task) return of("completed");
      // The date is a task of its own now, and the series goes on.
      return of("completed", {
        ...entry(task),
        id: done.id,
        date: done.date,
        time: done.dueTime,
        lastDate: done.lastDate,
        estimateMinutes: done.estimateMinutes ?? null,
        version: done.version,
        completed: true,
        repeats: false,
        occurrenceDate: undefined,
      });
    }
    case "move_to_trash":
      return of("trashed");
    case "restore_from_trash":
      return of("restored");
    case "start_focus":
    case "stop_focus": {
      const session = result.session as Extract<AssistantCard, { type: "focus" }>["session"] | null;
      if (!session) return;
      const { id, kind, status, taskId, taskTitle, plannedSeconds } = session;
      return {
        type: "focus",
        change: name === "start_focus" ? "started" : "stopped",
        changeIds,
        session: { id, kind, status, taskId, taskTitle, plannedSeconds },
      };
    }
  }
}

const kinds: Record<string, ChangeKind> = {
  create_task: "created",
  complete_task: "completed",
  move_to_trash: "trashed",
  restore_from_trash: "restored",
};

/**
 * The card of a call that wrote something and gives nothing to show, such as one
 * that failed afterwards. Every change can be undone from a card, except one of
 * the timer, which the history refuses.
 */
export function bareChange(name: string, changeIds: string[], args: Result = {}): AssistantCard {
  const target = targetOf(name, args);
  return {
    type: "change",
    change: kinds[name] ?? "updated",
    changeIds,
    ...(target && { target }),
    ...((name === "start_focus" || name === "stop_focus") && { timer: true }),
  };
}

/** The card of a call that succeeded, with the changes that it wrote. */
export function cardOf(
  name: string,
  result: Result,
  changeIds: string[],
  args: Result = {},
): AssistantCard | undefined {
  if (changeIds.length) return change(name, result, changeIds, args);
  switch (name) {
    case "get_task":
      return entries([result.task as Found]);
    // Nothing was written: an earlier call had done it.
    case "create_task":
    case "update_task":
    case "complete_task":
      return entries([result.task as Found]);
    case "search_tasks":
      return entries(result.tasks as Found[], result.total as number);
    case "list_calendar":
      return entries(result.entries as Found[], result.total as number);
    case "get_day_overview": {
      const lists = [result.entries, result.openTasks, result.completedTasks] as (
        | Found[]
        | undefined
      )[];
      const found = new Map(
        lists.flatMap((list) => list ?? []).map((task) => [`${task.id} ${task.date}`, task]),
      );
      // The lists overlap, which `totals` does not tell: as far as shown here.
      const { totals } = result as {
        totals: { entries: number; openTasks?: number; completedTasks?: number };
      };
      const shown = lists.reduce((sum, list) => sum + (list?.length ?? 0), 0);
      const all = totals.entries + (totals.openTasks ?? 0) + (totals.completedTasks ?? 0);
      return entries([...found.values()], all - (shown - found.size));
    }
  }
}
