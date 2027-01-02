// The input of the task, project and tag services. The UI and MCP use the same
// schemas, so that both accept exactly the same values.
import { z } from "zod";

import { recurrenceRuleSchema } from "./recurrence/rule";
import { auditedEntities, taskPriorities } from "./task-values";

export const maxLength = { title: 500, notes: 20_000, projectName: 100, tagName: 50 };
export const maxEstimateMinutes = 10_000;
export const maxTagsPerTask = 50;
export const maxSubtasksPerCreate = 100;
export const defaultProjectColor = "#64748b";

// PostgreSQL cannot store the null character.
export const text = () => z.string().refine((value) => !value.includes("\0"), "Invalid character");
export const name = (max: number) => text().trim().min(1).max(max);

const id = z.uuid().transform((value) => value.toLowerCase());
const title = name(maxLength.title);
const notes = text().max(maxLength.notes);
const priority = z.enum(taskPriorities);
/** A real calendar date as `YYYY-MM-DD`. PostgreSQL has no year 0. */
export const dueDateSchema = z.iso.date().refine((value) => !value.startsWith("0000"), "Invalid date");
/** `HH:MM`, returned with seconds, as the database does. */
const dueTime = z.iso.time({ precision: -1 }).transform((value) => `${value}:00`);
const estimateMinutes = z.int().min(1).max(maxEstimateMinutes);
const tagIds = z
  .array(id)
  .max(maxTagsPerTask)
  .transform((ids) => [...new Set(ids)].sort());
const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((value) => value.toLowerCase());
const tagName = text()
  .transform((value) => value.normalize("NFC").trim().replace(/\s+/g, " "))
  .pipe(z.string().min(1).max(maxLength.tagName));
/** Tags by name: an existing one, whatever its case, or else a new one. */
const tagNames = z.array(tagName).max(maxTagsPerTask);

/** The version that the caller last saw. A newer one is a conflict. */
export const expectedVersion = z.int().min(1).optional();
/**
 * The sibling to place an item after, or `null` for the first place. Without it,
 * an item that changes its list goes to the end and any other stays.
 */
const after = id.nullable().optional();

export const itemIdSchema = id;
export const versionSchema = z.strictObject({ expectedVersion });
/** One date of a series. Without it, an action is on the task or series itself. */
const occurrenceDate = dueDateSchema.optional();
export const occurrenceSchema = z.strictObject({ expectedVersion, occurrenceDate });
/** As `occurrenceSchema`. `wholeSeries` completes or reopens the series itself. */
export const completionSchema = z.strictObject({
  expectedVersion,
  occurrenceDate,
  wholeSeries: z.boolean().optional(),
});
export const skipOccurrenceSchema = z.strictObject({
  expectedVersion,
  occurrenceDate: dueDateSchema,
});

export const createTaskSchema = z.strictObject({
  /**
   * The ID of the new task, chosen by the caller, so that sending it again
   * creates no second task. See `createTask`.
   */
  id: id.optional(),
  title,
  notes: notes.default(""),
  priority: priority.default("none"),
  dueDate: dueDateSchema.nullable().default(null),
  dueTime: dueTime.nullable().default(null),
  /** The last day of a task that takes whole days, only without a time. */
  lastDate: dueDateSchema.nullable().default(null),
  recurrenceRule: recurrenceRuleSchema.nullable().default(null),
  estimateMinutes: estimateMinutes.nullable().default(null),
  projectId: id.nullable().optional(),
  parentId: id.nullable().default(null),
  tagIds: tagIds.default([]),
  tagNames: tagNames.default([]),
  /** Created with the task, in this order. Only for a task without a parent. */
  subtasks: z
    .array(z.strictObject({ id: id.optional(), title }))
    .max(maxSubtasksPerCreate)
    .default([]),
});

/**
 * Only the given fields change. Removing the date also removes time and rule.
 * `projectId` moves the task with its subtasks, but a subtask cannot change its
 * project. `tagIds` and `tagNames` together replace the tags.
 */
export const updateTaskSchema = z.strictObject({
  title: title.optional(),
  notes: notes.optional(),
  priority: priority.optional(),
  dueDate: dueDateSchema.nullable().optional(),
  dueTime: dueTime.nullable().optional(),
  lastDate: dueDateSchema.nullable().optional(),
  recurrenceRule: recurrenceRuleSchema.nullable().optional(),
  /** The series counts from the due date again, also with the same rule. */
  restartSeries: z.boolean().optional(),
  estimateMinutes: estimateMinutes.nullable().optional(),
  projectId: id.nullable().optional(),
  tagIds: tagIds.optional(),
  tagNames: tagNames.optional(),
  /** Changes only this date of a series, which becomes a task of its own. */
  occurrenceDate,
  expectedVersion,
});

/**
 * `parentId` makes a task a subtask, or a normal task again with `null`.
 * `projectId` moves it into a project or, with `null`, into the Inbox, and makes
 * a subtask a normal task.
 */
export const moveTaskSchema = z.strictObject({
  projectId: id.nullable().optional(),
  parentId: id.nullable().optional(),
  after,
  expectedVersion,
});

/**
 * The top level of a project or of the Inbox (`null`), open and completed apart.
 * `completedLimit` is the number of completed tasks to return, newest first.
 */
export const listTasksByStatusSchema = z.strictObject({
  projectId: id.nullable(),
  completedLimit: z.int().min(1).max(200).default(50),
});

/**
 * The top level of the Inbox and of all projects that are not archived. The
 * limits are the numbers of open and of newest completed tasks to return.
 */
export const listAllTasksSchema = z.strictObject({
  openLimit: z.int().min(1).max(500).default(500),
  completedLimit: z.int().min(1).max(200).default(50),
});

/** The top level of a project or of the Inbox (`null`), or the subtasks of a task. */
export const listTasksSchema = z.union([
  z.strictObject({ projectId: id.nullable() }),
  z.strictObject({ parentId: id }),
]);

export const createProjectSchema = z.strictObject({
  /** Chosen by the caller, so that sending it again creates no second project. */
  id: id.optional(),
  name: name(maxLength.projectName),
  color: color.default(defaultProjectColor),
});
export const updateProjectSchema = z.strictObject({
  name: name(maxLength.projectName).optional(),
  color: color.optional(),
  expectedVersion,
});
export const moveProjectSchema = z.strictObject({ after, expectedVersion });
export const listProjectsSchema = z.strictObject({
  includeArchived: z.boolean().default(false),
});

export const createTagSchema = z.strictObject({ name: tagName });
export const renameTagSchema = z.strictObject({ name: tagName, expectedVersion });
export const assignTagsSchema = z.strictObject({ tagIds, expectedVersion });

/** The newest entries of the trash, `limit` of them. */
export const listTrashSchema = z.strictObject({
  limit: z.int().min(1).max(10_000).default(50),
});
/** `mark` is what the user saw, from the list of the trash. */
export const deleteForGoodSchema = z.strictObject({ mark: z.string().regex(/^[0-9a-f]{64}$/) });

export const maxHistoryPage = 100;

/**
 * A page of the history, the newest changes first. `before` is the `nextBefore`
 * of the page before this one. With `item`, only the changes of that item.
 */
export const listHistorySchema = z.strictObject({
  before: z.int().min(1).optional(),
  limit: z.int().min(1).max(maxHistoryPage).default(30),
  item: z.strictObject({ kind: z.enum(auditedEntities), id }).optional(),
});
