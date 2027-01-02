// Moving to the trash and back. No tool deletes for good: only the user can, in
// the app.
import { z } from "zod";

import type { ToolAuthor } from "../services/actor";
import { changedVersions } from "../services/history";
import type { Project, Task } from "../services/records";
import { restoreProject, trashProject } from "../services/projects";
import type { WriteResult } from "../services/results";
import { restoreTask, trashTask, type CompletionResult } from "../services/tasks";
import { readTimeZone } from "../services/user-settings";

import { conflictError, cutNotesAdvice, ToolError, unwrap } from "./results";
import { compactTask, taskOutput } from "./tasks";
import { defineTool } from "./tool";

const projectOutput = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  archived: z.boolean(),
  version: z.int(),
});

const compactProject = ({ id, name, color, archivedAt, version }: Project) => ({
  id,
  name,
  color,
  archived: !!archivedAt,
  version,
});

const types = ["task", "project"] as const;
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
  tasksAlsoMoved: z
    .int()
    .optional()
    .describe("Subtasks, or tasks of a project, that went into the trash with it."),
  note: z.string().optional(),
  timeZone: z.string().describe("The time zone of the user."),
});

const notFound: Record<Type, string> = {
  task: "No task has this ID. Check the type, or call search_tasks for valid IDs.",
  project: "No project has this ID. Check the type, or call list_projects for valid IDs.",
};

type Result = WriteResult<unknown> & Pick<CompletionResult, "occurrence" | "leftOut">;
type Services = {
  [T in Type]: (author: ToolAuthor, id: string, input: object) => Promise<Result>;
};

const trashing: Services = { task: trashTask, project: trashProject };
const restoring: Services = { task: restoreTask, project: restoreProject };

/** The item in the compact form of its type. */
const itemOf = async (author: ToolAuthor, type: Type, item: unknown) =>
  type === "task"
    ? { task: await compactTask(author, item as Task) }
    : { project: compactProject(item as Project) };

async function apply(
  services: Services,
  author: ToolAuthor,
  { type, id, version }: z.output<typeof input>,
  occurrenceDate?: string,
) {
  const result = await services[type](author, id, {
    expectedVersion: version,
    ...(occurrenceDate && { occurrenceDate }),
  });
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
    "Moves a task or project into the trash, from where it can be restored.",
    "A task takes its subtasks with it, a project all its tasks.",
    "Of a repeating task, `occurrenceDate` removes only that date, which becomes a task of",
    "its own in the trash, whose `id` the answer gives. Without it the series goes as a",
    "whole.",
    "Keep `type` and `id` of the answer: restore_from_trash needs them, and no tool lists",
    "the trash. Only the user can delete for good, in the app.",
  ].join(" "),
  input: input.extend({
    occurrenceDate: z
      .string()
      .max(10)
      .describe("Of a repeating task: only this date, as list_calendar names it.")
      .optional(),
  }),
  output,
  destructive: true,
  idempotent: true,
  async run(author, { occurrenceDate, ...args }) {
    if (occurrenceDate && args.type !== "task") {
      throw new ToolError("Only a task has dates. Leave occurrenceDate out.");
    }
    const result = await apply(trashing, author, args, occurrenceDate);
    const { changeId } = result;
    if (result.leftOut) {
      return {
        type: args.type,
        id: args.id.toLowerCase(),
        inTrash: false,
        note:
          "This date is left out of the series already, so there is nothing to move to the " +
          "trash. The series itself stays.",
        timeZone: await readTimeZone(author),
      };
    }
    // The task that the date became, which is what is in the trash.
    const occurrence = result.occurrence?.id;
    const id = occurrence ?? args.id.toLowerCase();
    // The change wrote the item itself and what went with it.
    const written = changeId ? unwrap(await changedVersions(author, changeId)).value : [];
    const taken = occurrence ? undefined : written.filter((item) => item.id !== id).length;
    return {
      type: args.type,
      id,
      inTrash: true,
      // A date of a series is a task of its own now, which `id` names.
      ...(occurrence ? {} : await itemOf(author, args.type, result.value)),
      ...(changeId
        ? { tasksAlsoMoved: taken }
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
    "Brings a task or project back from the trash, with `type` and `id` as",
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
      ...(!result.changeId && { note: "It was not in the trash, so nothing was changed." }),
      timeZone: await readTimeZone(author),
    };
  },
});

export const trashTools = [moveToTrash, restoreFromTrash];
