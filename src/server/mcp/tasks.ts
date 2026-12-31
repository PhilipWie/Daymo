// The tools about tasks.
import { z } from "zod";

import {
  dueFilters,
  searchLimits,
  searchSorts,
  searchStatuses,
  sortOrders,
} from "../../lib/task-search";
import { taskPriorities, taskStatuses } from "../../lib/task-values";
import { listProjects } from "../services/projects";
import { listTags } from "../services/tags";
import { searchTasks } from "../services/task-search";

import { pageInfo, pageInput, pageOutput } from "./pages";
import { unwrap } from "./results";
import { defineTool } from "./tool";

const NOTES_LENGTH = 200;

const ids = (what: string) => z.array(z.string().max(100)).max(searchLimits.ids).describe(what);
const date = (what: string) => z.string().max(10).describe(`${what}, as YYYY-MM-DD.`);
const named = z.object({ id: z.string(), name: z.string() });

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
    tasks: z.array(
      z.object({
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
      }),
    ),
    ...pageOutput,
    timeZone: z.string().describe("In which dates, times and 'overdue' are meant."),
  }),
  async run(author, input) {
    const found = unwrap(
      await searchTasks(author, input, undefined, undefined, { notesLength: NOTES_LENGTH }),
    ).value;
    const nameById = (items: { id: string; name: string }[]) =>
      new Map(items.map(({ id, name }) => [id, { id, name }]));
    const projects = nameById(
      unwrap(await listProjects(author, { includeArchived: true })).value,
    );
    const tags = nameById(unwrap(await listTags(author)).value);

    return {
      tasks: found.items.map((task) => ({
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
        // One that was deleted since the search is left out.
        tags: task.tagIds.flatMap((id) => tags.get(id) ?? []),
        repeats: !!task.recurrenceRule,
        version: task.version,
      })),
      ...pageInfo(found.total, found.nextOffset),
      timeZone: found.timeZone,
    };
  },
});

export const taskTools = [search];
