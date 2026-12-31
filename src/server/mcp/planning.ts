// Planning a task as a time block.
import { z } from "zod";

import { maxBlockMinutes, suggestedBlockMinutes } from "../../lib/block-length";
import { today } from "../../lib/due-date";
import type { McpAuthor } from "../services/actor";
import { getTask } from "../services/tasks";
import { createBlock, updateBlock, type TimeBlock } from "../services/time-blocks";

import { blockEntry, entrySchema, readEntries, userZone } from "./calendar";
import { createOnce, idempotencyKey } from "./idempotency";
import { conflictError, logFailure, ToolError, unwrap } from "./results";
import { localTimes, timeFormats } from "./times";
import { defineTool } from "./tool";

const MAX_OVERLAPS = 5;

const notFound =
  "Time block not found. Call list_events for valid IDs. The blocks of a task in the trash " +
  "are not found.";

/** The block as a calendar shows it, with the title of its task. */
async function view(author: McpAuthor, block: TimeBlock, zone: string) {
  const task = unwrap(await getTask(author, block.taskId), { notFound }).value;
  return blockEntry(
    { ...block, title: task.title, completed: task.status === "completed" },
    zone,
  );
}

/** What else is at the time of the block. All-day events take no time. */
async function overlapping(author: McpAuthor, block: TimeBlock, zone: string) {
  const entries = await readEntries(
    author,
    today(block.startsAt, zone),
    today(block.endsAt, zone),
    zone,
  );
  return entries.flatMap(({ entry }) => {
    const { id, title, allDay, start, end } = entry();
    return !allDay &&
      id !== block.id &&
      Date.parse(start) < block.endsAt.getTime() &&
      Date.parse(end) > block.startsAt.getTime()
      ? [{ title, start, end }]
      : [];
  });
}

const input = z.strictObject({
  taskId: z.uuid().describe("To plan a task: its ID, from search_tasks.").optional(),
  blockId: z
    .uuid()
    .describe("To move a time block that exists instead: its ID, from list_events.")
    .optional(),
  version: z.int().min(1).describe("Of the block, only with blockId.").optional(),
  start: z.string().max(40).describe(`${timeFormats}.`).optional(),
  end: z.string().max(40).describe("In the same formats as start.").optional(),
  minutes: z.int().min(1).max(maxBlockMinutes).describe("The length, instead of end.").optional(),
  timeZone: z
    .string()
    .max(100)
    .describe("The IANA zone of local times. The default is that of the user.")
    .optional(),
  idempotencyKey,
});

/** Why the arguments of planning and of moving are mixed up. */
function refusedForm({ taskId, blockId, version, start, idempotencyKey }: z.output<typeof input>) {
  if (blockId === undefined) {
    if (version !== undefined) return "version goes only with blockId.";
    if (taskId === undefined || start === undefined) {
      return "To plan a task give taskId and start. To move a block give blockId and version.";
    }
    return;
  }
  if (version === undefined) return "To move a block give its version too, from list_events.";
  if (taskId !== undefined) return "A block keeps its task. Give blockId or taskId, not both.";
  if (idempotencyKey !== undefined) {
    return "idempotencyKey goes only with taskId. Moving is safe to repeat with the version.";
  }
}

const schedule = defineTool({
  name: "schedule_task",
  scope: "read_write",
  title: "Plan a task",
  description: [
    "Plans time for working on a task, as a time block in the calendar, or moves such a block.",
    "A time block belongs to a task and shows its title. An event (create_event) is an",
    "appointment of its own, without a task. A task can have several blocks.",
    "To plan, give `taskId` and `start`, and `end` or `minutes`. With neither, the block is as",
    "long as the estimate of the task, or 30 minutes if it has none.",
    'Example: { "taskId": "…", "start": "2027-01-05T09:00:00+01:00", "minutes": 60 }.',
    "To move a block, give `blockId` and its `version`: a new `start` alone keeps the length.",
    "Blocks may overlap. `overlaps` names what else is at that time: tell the user.",
    "Call find_free_slots first to find free time. This tool cannot remove a block:",
    "only the user can, in the app.",
    "Give an `idempotencyKey` so that a retry does not plan a second block.",
  ].join(" "),
  input,
  output: z.object({
    block: entrySchema,
    created: z.boolean().describe("A new block was planned by this call."),
    changed: z.boolean().describe("Something was written by this call."),
    overlaps: z
      .array(z.object({ title: z.string(), start: z.string(), end: z.string() }))
      .describe(`Events and blocks at the same time, at most ${MAX_OVERLAPS}.`),
    overlapCount: z.int().describe("All of them."),
    note: z.string().optional(),
    timeZone: z.string().describe("The time zone of the user, of all times."),
  }),
  // Moving overwrites the time of a block.
  destructive: true,
  async run(author, args) {
    const refused = refusedForm(args);
    if (refused) throw new ToolError(refused);
    const zone = await userZone(author);
    const { taskId, blockId, version, idempotencyKey: key, ...given } = args;
    const times = localTimes(given, zone);

    let block: TimeBlock;
    let changed: boolean;
    if (blockId === undefined) {
      let { minutes } = times;
      if (times.end === undefined && minutes === undefined) {
        // A task that is not found is for the service to refuse.
        const task = await getTask(author, taskId!);
        minutes = suggestedBlockMinutes(
          task.status === "ok" ? task.value.estimateMinutes : null,
        );
      }
      const result = await createOnce(
        author,
        { tool: "schedule_task", kind: "time_block", key },
        (id) => createBlock(author, { ...times, minutes, taskId, ...(id && { id }) }),
      );
      block = result.value;
      changed = !!result.changeId;
    } else {
      const result = await updateBlock(author, blockId, { ...times, expectedVersion: version });
      if (result.status === "conflict") {
        throw conflictError(await view(author, result.current, zone));
      }
      const moved = unwrap(result, { notFound });
      block = moved.value;
      changed = !!moved.changeId;
    }

    // The block is written, so a failure here must not look like a refusal.
    let overlaps: { title: string; start: string; end: string }[] = [];
    let note: string | undefined;
    try {
      overlaps = await overlapping(author, block, zone);
    } catch (error) {
      if (!(error instanceof ToolError)) logFailure("tool schedule_task overlaps", error);
      note = "Overlaps could not be checked. See list_events.";
    }
    // Nor a failure to read what names it.
    let shown: z.input<typeof entrySchema>;
    try {
      shown = await view(author, block, zone);
    } catch (error) {
      if (!(error instanceof ToolError)) logFailure("tool schedule_task title", error);
      shown = {
        ...blockEntry({ ...block, title: "", completed: false }, zone),
        taskCompleted: undefined,
      };
      note = [note, "The block was written, but its task could not be read."]
        .filter(Boolean)
        .join(" ");
    }
    return {
      block: shown,
      created: blockId === undefined && changed,
      changed,
      overlaps: overlaps.slice(0, MAX_OVERLAPS),
      overlapCount: overlaps.length,
      ...(note && { note }),
      timeZone: zone,
    };
  },
});

export const planTools = [schedule];
