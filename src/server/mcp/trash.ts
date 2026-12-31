// Moving to the trash and back. No tool deletes for good: only the user can, in
// the app.
import { z } from "zod";

import { isoWithOffset } from "../../lib/time-zone";
import type { McpAuthor } from "../services/actor";
import { restoreEvent, trashEvent } from "../services/events";
import { changedVersions } from "../services/history";
import type { CalendarEvent, Project, Task } from "../services/records";
import { restoreProject, trashProject } from "../services/projects";
import type { WriteResult } from "../services/results";
import { restoreTask, trashTask, type CompletionResult } from "../services/tasks";
import { readTimeZone } from "../services/user-settings";

import { userZone } from "./calendar";
import { conflictError, cutNotesAdvice, unwrap } from "./results";
import { compactTask, taskOutput } from "./tasks";
import { defineTool } from "./tool";

const projectOutput = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  archived: z.boolean(),
  version: z.int(),
});

const eventOutput = z.object({
  id: z.string(),
  title: z.string(),
  allDay: z.boolean(),
  start: z.string().describe("ISO 8601 with offset. Of an all-day event, its first date."),
  end: z.string().describe("ISO 8601 with offset. Of an all-day event, its last date."),
  repeats: z.boolean(),
  version: z.int(),
});

const compactProject = ({ id, name, color, archivedAt, version }: Project) => ({
  id,
  name,
  color,
  archived: !!archivedAt,
  version,
});

const compactEvent = (event: CalendarEvent, timeZone: string) => ({
  id: event.id,
  title: event.title,
  allDay: event.allDay,
  start: event.allDay ? event.startDate! : isoWithOffset(event.startsAt!, timeZone),
  end: event.allDay ? event.endDate! : isoWithOffset(event.endsAt!, timeZone),
  repeats: !!event.recurrenceRule,
  version: event.version,
});

const types = ["task", "project", "event"] as const;
type Type = (typeof types)[number];

const input = z.strictObject({
  type: z.enum(types),
  id: z.uuid().describe("The ID of the item."),
  version: z
    .int()
    .min(1)
    .describe(
      "If given, nothing is written when the item was changed since. It covers the item " +
        "itself, not its subtasks or the tasks of a project.",
    )
    .optional(),
});

const output = z.object({
  type: z.enum(types),
  id: z.string(),
  inTrash: z.boolean(),
  task: taskOutput.optional(),
  project: projectOutput.optional(),
  event: eventOutput.optional(),
  tasksAlsoMoved: z
    .int()
    .optional()
    .describe("Subtasks, or tasks of a project, that went into the trash with it."),
  nextOccurrence: z
    .object({ id: z.string(), outcome: z.string(), dueDate: z.string().nullable() })
    .optional()
    .describe("Restoring a subtask can reopen a repeating parent, which concerns this task."),
  note: z.string().optional(),
  timeZone: z.string().describe("The time zone of the user."),
});

const notFound: Record<Type, string> = {
  task: "No task has this ID. Check the type, or call search_tasks for valid IDs.",
  project: "No project has this ID. Check the type, or call list_projects for valid IDs.",
  event: "No event has this ID. Check the type, or call list_events for valid IDs.",
};

// Only restoring a task has something to say about a next occurrence.
type Result = WriteResult<unknown> & Pick<CompletionResult, "nextOccurrence">;
type Services = {
  [T in Type]: (author: McpAuthor, id: string, input: object) => Promise<Result>;
};

const trashing: Services = { task: trashTask, project: trashProject, event: trashEvent };
const restoring: Services = { task: restoreTask, project: restoreProject, event: restoreEvent };

/** The item in the compact form of its type. */
const itemOf = async (author: McpAuthor, type: Type, item: unknown) =>
  type === "task"
    ? { task: await compactTask(author, item as Task) }
    : type === "project"
      ? { project: compactProject(item as Project) }
      : { event: compactEvent(item as CalendarEvent, await userZone(author)) };

async function apply(
  services: Services,
  author: McpAuthor,
  { type, id, version }: z.output<typeof input>,
) {
  const result = await services[type](author, id, { expectedVersion: version });
  if (result.status === "conflict") {
    const current = Object.values(await itemOf(author, type, result.current))[0]!;
    // get_task does not find what is in the trash.
    const trashed = !!(result.current as { deletedAt: Date | null }).deletedAt;
    throw conflictError(current, trashed ? "" : cutNotesAdvice(current));
  }
  return unwrap(result, { notFound: notFound[type] });
}

const moveToTrash = defineTool({
  name: "move_to_trash",
  scope: "read_write",
  title: "Move to trash",
  description: [
    "Moves a task, project or event into the trash, from where it can be restored.",
    "A task takes its subtasks with it, a project all its tasks, and a repeating event goes as",
    "a whole series: single occurrences cannot be trashed with this.",
    "Keep `type` and `id` of the answer: restore_from_trash needs them, and no tool lists",
    "the trash. Only the user can delete for good, in the app.",
  ].join(" "),
  input,
  output,
  destructive: true,
  idempotent: true,
  async run(author, args) {
    const { value, changeId } = await apply(trashing, author, args);
    // The change wrote the item itself and what went with it.
    const written = changeId ? unwrap(await changedVersions(author, changeId)).value : [];
    return {
      type: args.type,
      id: args.id.toLowerCase(),
      inTrash: true,
      ...(await itemOf(author, args.type, value)),
      ...(changeId
        ? { tasksAlsoMoved: written.filter((item) => item.id !== args.id.toLowerCase()).length }
        : { note: "It was in the trash already, so nothing was changed." }),
      timeZone: await readTimeZone(author),
    };
  },
});

const restoreFromTrash = defineTool({
  name: "restore_from_trash",
  scope: "read_write",
  title: "Restore from trash",
  description: [
    "Brings a task, project or event back from the trash, with `type` and `id` as",
    "move_to_trash answered them. What went into the trash with it comes back too.",
    "A task whose project is still in the trash goes into the Inbox, and a subtask whose",
    "parent is still there becomes a normal task.",
  ].join(" "),
  input,
  output,
  idempotent: true,
  async run(author, args) {
    const result = await apply(restoring, author, args);
    return {
      type: args.type,
      id: args.id.toLowerCase(),
      inTrash: false,
      ...(await itemOf(author, args.type, result.value)),
      nextOccurrence: result.nextOccurrence,
      ...(!result.changeId && { note: "It was not in the trash, so nothing was changed." }),
      timeZone: await readTimeZone(author),
    };
  },
});

export const trashTools = [moveToTrash, restoreFromTrash];
