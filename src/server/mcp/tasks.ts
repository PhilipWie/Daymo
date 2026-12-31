// The tools about tasks.
import { z } from "zod";

import { isOverdue } from "../../lib/due-date";

import {
  dueFilters,
  searchLimits,
  searchSorts,
  searchStatuses,
  sortOrders,
} from "../../lib/task-search";
import {
  maxEstimateMinutes,
  maxLength,
  maxSubtasksPerCreate,
  maxTagsPerTask,
} from "../../lib/task-input";
import { taskPriorities, taskStatuses } from "../../lib/task-values";
import { isoWithOffset } from "../../lib/time-zone";
import type { McpAuthor } from "../services/actor";
import { listProjects } from "../services/projects";
import { listTags } from "../services/tags";
import type { Task } from "../services/records";
import { searchTasks, type TaskHit } from "../services/task-search";
import {
  completeTask,
  createTask,
  getTask,
  listTasks,
  updateTask,
} from "../services/tasks";
import { readTimeZone } from "../services/user-settings";

import { userZone } from "./calendar";
import { createOnce, idempotencyKey } from "./idempotency";
import { pageInfo, pageInput, pageOutput } from "./pages";
import { conflictError, cutNotesAdvice, unwrap } from "./results";
import { defineTool } from "./tool";

const NOTES_LENGTH = 200;

const ids = (what: string) => z.array(z.string().max(100)).max(searchLimits.ids).describe(what);
const date = (what: string) => z.string().max(10).describe(`${what}, as YYYY-MM-DD.`);
const named = z.object({ id: z.string(), name: z.string() });

/** A task as every tool answers it. */
export const taskOutput = z.object({
  id: z.string(),
  title: z.string(),
  notes: z.string().optional(),
  notesTruncated: z.boolean().optional(),
  status: z.enum(taskStatuses),
  priority: z.enum(taskPriorities),
  dueDate: z.string().nullable().describe("YYYY-MM-DD"),
  dueTime: z.string().nullable().describe("HH:MM"),
  overdue: z.boolean(),
  project: named.nullable().describe("Null is the Inbox."),
  parent: z
    .object({ id: z.string(), title: z.string() })
    .nullable()
    .describe("Set for a subtask."),
  tags: z.array(named),
  repeats: z.boolean(),
  version: z.int().describe("Counts the changes of the task."),
});

async function compactHits(author: McpAuthor, hits: TaskHit[]) {
  const nameById = (items: { id: string; name: string }[]) =>
    new Map(items.map(({ id, name }) => [id, { id, name }]));
  const projects = nameById(unwrap(await listProjects(author, { includeArchived: true })).value);
  const tags = nameById(unwrap(await listTags(author)).value);

  return hits.map((task) => ({
    id: task.id,
    title: task.title,
    ...(task.notes?.text && {
      notes: task.notes.truncated ? `${task.notes.text}…` : task.notes.text,
      notesTruncated: task.notes.truncated,
    }),
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate,
    dueTime: task.dueTime?.slice(0, 5) ?? null,
    overdue: task.overdue,
    project: (task.projectId && projects.get(task.projectId)) || null,
    parent: task.parent,
    // One that was deleted since the read is left out.
    tags: task.tagIds.flatMap((id) => tags.get(id) ?? []),
    repeats: !!task.recurrenceRule,
    version: task.version,
  }));
}

/** The same form for a task that a service returned after a change. */
export async function compactTask(author: McpAuthor, task: Task) {
  const found = task.parentId ? await getTask(author, task.parentId) : undefined;
  // By characters, as the search cuts them.
  const notes = [...task.notes];
  const hit: TaskHit = {
    ...task,
    parent: found?.status === "ok" ? { id: found.value.id, title: found.value.title } : null,
    overdue:
      task.status === "open" && isOverdue(task, new Date(), await readTimeZone(author)),
    notes: {
      text: notes.slice(0, NOTES_LENGTH).join(""),
      truncated: notes.length > NOTES_LENGTH,
    },
  };
  return (await compactHits(author, [hit]))[0]!;
}

const fullTaskOutput = taskOutput.extend({
  estimateMinutes: z.int().nullable(),
  recurrenceRule: z.string().nullable().describe("An RFC 5545 rule, or null."),
  completedAt: z.string().optional().describe("ISO 8601 with offset."),
});

/** A task with all that can be overwritten: nothing cut. */
async function fullTask(author: McpAuthor, task: Task) {
  return {
    ...(await compactTask(author, task)),
    notes: task.notes,
    notesTruncated: false,
    estimateMinutes: task.estimateMinutes,
    recurrenceRule: task.recurrenceRule,
    ...(task.completedAt && {
      completedAt: isoWithOffset(task.completedAt, await userZone(author)),
    }),
  };
}

/** The conflict of a change that does not overwrite notes. */
async function taskConflict(author: McpAuthor, task: Task) {
  const current = await compactTask(author, task);
  return conflictError(current, cutNotesAdvice(current));
}

const search = defineTool({
  name: "search_tasks",
  scope: "read",
  title: "Search tasks",
  description: [
    "Searches and filters the tasks of the user. Without arguments it lists the open tasks,",
    "the one that is due first at the top. All filters combine with 'and'.",
    "Use it to find tasks and their IDs, or to see what is due or overdue.",
    "Tasks in the trash are never found. Subtasks are found like tasks and name their parent.",
    `Notes are cut after ${NOTES_LENGTH} characters, marked with '…' and \`notesTruncated\`.`,
    "get_task gives one task in full.",
    "Dates and times are in the time zone of the user.",
  ].join(" "),
  input: z.strictObject({
    text: z
      .string()
      .max(searchLimits.textLength)
      .describe(
        `Words that all must occur in the title or the notes, at most ${searchLimits.words}.`,
      )
      .optional(),
    status: z.enum(searchStatuses).describe("The default is open.").optional(),
    projects: ids("Project IDs from list_projects, or 'inbox'. One of them is enough.").optional(),
    tags: ids("Tag IDs from list_projects. A task needs all of them.").optional(),
    priorities: z
      .array(z.enum(taskPriorities))
      .max(taskPriorities.length)
      .describe("One of them is enough.")
      .optional(),
    due: z
      .enum(dueFilters)
      .describe("overdue: open and past due. today: due today. none: without a due date.")
      .optional(),
    dueFrom: date("Due on this day or later").optional(),
    dueTo: date("Due on this day or earlier").optional(),
    sort: z.enum(searchSorts).describe("The default is due.").optional(),
    order: z
      .enum(sortOrders)
      .describe("The default is asc for due and title, desc for priority and created.")
      .optional(),
    ...pageInput(25, searchLimits.pageSize),
  }),
  output: z.object({
    tasks: z.array(taskOutput),
    ...pageOutput,
    timeZone: z.string().describe("In which dates, times and 'overdue' are meant."),
  }),
  async run(author, input) {
    const found = unwrap(
      await searchTasks(author, input, undefined, undefined, { notesLength: NOTES_LENGTH }),
    ).value;
    return {
      tasks: await compactHits(author, found.items),
      ...pageInfo(found.total, found.nextOffset),
      timeZone: found.timeZone,
    };
  },
});

const timeZone = z.string().describe("In which dates, times and 'overdue' are meant.");
const taskId = z.uuid().describe("The ID of the task, from search_tasks.");
const version = z.int().min(1);

const nextOccurrence = z
  .object({
    id: z.string(),
    outcome: z.enum(["created", "restored", "trashed", "kept"]),
    dueDate: z.string().nullable(),
  })
  .optional()
  .describe("What happened to the next task of a repeating one.");

const notFound = "Task not found. Call search_tasks for valid IDs. One in the trash must be restored first.";

// What both creating and changing take. The service checks the values.
const fields = {
  notes: z.string().max(maxLength.notes).describe("Plain text or Markdown."),
  dueDate: z.string().max(10).describe("YYYY-MM-DD, in the time zone of the user."),
  dueTime: z.string().max(5).describe("HH:MM, only together with a due date."),
  priority: z.enum(taskPriorities),
  estimateMinutes: z.int().min(1).max(maxEstimateMinutes).describe("How long it takes."),
  tagIds: z.array(z.string().max(100)).max(maxTagsPerTask).describe("Tag IDs from list_projects."),
  tagNames: z
    .array(z.string().max(maxLength.tagName))
    .max(maxTagsPerTask)
    .describe("Tags by name. A name that no tag has yet creates that tag."),
  recurrenceRule: z
    .string()
    .max(200)
    .describe(
      "Makes the task repeat: an RFC 5545 rule without 'RRULE:'. The series counts from the " +
        "due date that the task has when the rule is set or changed. " +
        "Examples: FREQ=WEEKLY;BYDAY=MO,TH and FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1;COUNT=4.",
    ),
};

const get = defineTool({
  name: "get_task",
  scope: "read",
  title: "Get task",
  description: [
    "Returns one task in full: its whole notes, which other tools cut, how long it takes,",
    "its recurrence rule and its subtasks. Use it before you replace the notes of a task.",
    "A task in the trash is not found.",
    "Dates and times are in the time zone of the user.",
  ].join(" "),
  input: z.strictObject({ id: taskId }),
  output: z.object({
    task: fullTaskOutput,
    subtasks: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        status: z.enum(taskStatuses),
        version: z.int(),
      }),
    ),
    timeZone,
  }),
  async run(author, { id }) {
    const task = unwrap(await getTask(author, id), { notFound }).value;
    const below = unwrap(await listTasks(author, { parentId: task.id })).value;
    return {
      task: await fullTask(author, task),
      subtasks: below,
      timeZone: await readTimeZone(author),
    };
  },
});

const create = defineTool({
  name: "create_task",
  scope: "read_write",
  title: "Create task",
  description: [
    "Creates a task. Only the title is required. Without a project it goes into the Inbox.",
    "With `parentId` it is a subtask, which is in the project of its parent, cannot repeat",
    "and has no subtasks. A new subtask reopens a completed parent.",
    "Give an `idempotencyKey` so that a retry does not create a second task.",
  ].join(" "),
  input: z.strictObject({
    title: z.string().max(maxLength.title),
    notes: fields.notes.optional(),
    projectId: z.string().max(100).describe("A project ID from list_projects.").optional(),
    parentId: z.string().max(100).describe("The ID of a task, to create a subtask.").optional(),
    dueDate: fields.dueDate.optional(),
    dueTime: fields.dueTime.optional(),
    priority: fields.priority.optional(),
    tagIds: fields.tagIds.optional(),
    tagNames: fields.tagNames.optional(),
    estimateMinutes: fields.estimateMinutes.optional(),
    subtasks: z
      .array(z.string().max(maxLength.title))
      .max(maxSubtasksPerCreate)
      .describe("Titles of subtasks to create with it, in this order.")
      .optional(),
    recurrenceRule: fields.recurrenceRule.optional(),
    idempotencyKey,
  }),
  output: z.object({
    task: taskOutput,
    subtasks: z.array(z.object({ id: z.string(), title: z.string() })),
    created: z.boolean().describe("False: an earlier call with this key created it."),
    nextOccurrence,
    timeZone,
  }),
  async run(author, { idempotencyKey: key, subtasks, ...input }) {
    const result = await createOnce(author, { tool: "create_task", kind: "task", key }, (id) =>
      createTask(author, {
        ...input,
        ...(id && { id }),
        ...(subtasks && { subtasks: subtasks.map((title) => ({ title })) }),
      }),
    );
    const below = unwrap(await listTasks(author, { parentId: result.value.id })).value;
    return {
      task: await compactTask(author, result.value),
      subtasks: below.map(({ id, title }) => ({ id, title })),
      created: !!result.changeId,
      nextOccurrence: result.nextOccurrence,
      timeZone: await readTimeZone(author),
    };
  },
});

const update = defineTool({
  name: "update_task",
  scope: "read_write",
  title: "Change task",
  description: [
    "Changes a task. Give its `id`, the `version` that you have read, and only the fields to",
    "change. null removes a value. If the task was changed since that version, nothing is",
    "written and the answer shows its present state.",
    "`notes` replaces the whole text: read the task with get_task before you replace them.",
    "`tagIds` and `tagNames` together replace all tags of the task.",
    "Of a repeating task, a new `dueDate` alone moves only this occurrence, and the next ones",
    "follow the old rhythm. With `restartSeries` the series counts from the new date.",
    "This cannot complete or reopen a task: see complete_task.",
  ].join(" "),
  input: z.strictObject({
    id: taskId,
    version: version.describe("The `version` of the task as you have read it."),
    title: z.string().max(maxLength.title).optional(),
    notes: fields.notes.optional(),
    projectId: z
      .string()
      .max(100)
      .nullable()
      .describe("Moves it, with its subtasks, to this project. null is the Inbox.")
      .optional(),
    dueDate: fields.dueDate
      .nullable()
      .describe("YYYY-MM-DD. null removes it, with the due time and the recurrence.")
      .optional(),
    dueTime: fields.dueTime.nullable().optional(),
    priority: fields.priority.optional(),
    tagIds: fields.tagIds.optional(),
    tagNames: fields.tagNames.optional(),
    estimateMinutes: fields.estimateMinutes.nullable().optional(),
    recurrenceRule: fields.recurrenceRule.nullable().optional(),
    restartSeries: z
      .boolean()
      .describe("true: the series of a repeating task counts from its due date again.")
      .optional(),
  }),
  output: z.object({ task: taskOutput, changed: z.boolean(), timeZone }),
  destructive: true,
  // The version of the first call is old by the second one.
  idempotent: true,
  async run(author, { id, version: expectedVersion, ...changes }) {
    const result = await updateTask(author, id, { ...changes, expectedVersion });
    if (result.status === "conflict") {
      throw conflictError(
        await fullTask(author, result.current),
        "If you change the notes, merge yours with the ones shown here.",
      );
    }
    const { value, changeId } = unwrap(result, { notFound });
    return {
      task: await compactTask(author, value),
      changed: !!changeId,
      timeZone: await readTimeZone(author),
    };
  },
});

const complete = defineTool({
  name: "complete_task",
  scope: "read_write",
  title: "Complete task",
  description: [
    "Marks a task as done, with its open subtasks. A repeating task gets its next occurrence,",
    "which `nextOccurrence` names. Completing a completed task changes nothing.",
    "Only the user can reopen a task, in the app.",
  ].join(" "),
  input: z.strictObject({
    id: taskId,
    version: version
      .describe("If given, nothing is written when the task was changed since.")
      .optional(),
  }),
  output: z.object({
    task: taskOutput,
    nextOccurrence,
    note: z.string().optional(),
    timeZone,
  }),
  idempotent: true,
  async run(author, { id, version: expectedVersion }) {
    const result = await completeTask(author, id, { expectedVersion });
    if (result.status === "conflict") {
      throw await taskConflict(author, result.current);
    }
    const done = unwrap(result, { notFound });
    const note = [
      !done.changeId && "It was completed already, so nothing was changed.",
      done.seriesEnded && "It was the last occurrence of its series.",
      done.ruleUnsupported && "Its recurrence rule cannot be calculated, so nothing follows.",
    ]
      .filter(Boolean)
      .join(" ");
    return {
      task: await compactTask(author, done.value),
      nextOccurrence: done.nextOccurrence,
      ...(note && { note }),
      timeZone: await readTimeZone(author),
    };
  },
});

export const taskTools = [search, get, create, update, complete];
