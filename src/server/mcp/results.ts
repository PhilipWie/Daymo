// What the tools answer: a structured result, or an error that the agent can act on.
import type { CallToolResult } from "@modelcontextprotocol/server";

import type { Invalid, InvalidReason } from "../services/results";

/** Its message goes to the agent, so it must not contain anything internal. */
export class ToolError extends Error {}

export const structuredResult = (content: Record<string, unknown>): CallToolResult => ({
  structuredContent: content,
  // For clients that only read text.
  content: [{ type: "text", text: JSON.stringify(content) }],
});

// What `withoutQueryDetails` makes of an error says nothing about the data.
const withoutDetails = /^(Database query failed \([\w ]+\)|Unexpected \w+)\.$/;

/** One line, without content, token or arguments. */
export function logFailure(where: string, error?: unknown) {
  const known = error instanceof Error && withoutDetails.test(error.message);
  const what = known ? ` ${error.message}` : "";
  console.error(`${new Date().toISOString()} MCP ${where} failed.${what}`);
}

export function errorResult(tool: string, error: unknown): CallToolResult {
  const expected = error instanceof ToolError;
  if (!expected) logFailure(`tool ${tool}`, error);
  const text = expected ? error.message : "Something went wrong in Daymo. Try again later.";
  return { content: [{ type: "text", text }], isError: true };
}

/** What to do about a refusal, where naming the fields is not enough. */
const hints: Partial<Record<InvalidReason, string>> = {
  project_not_found: "Project not found. Call list_projects for valid IDs.",
  tag_not_found: "Tag not found. Call list_projects for valid tag IDs.",
  parent_not_found: "Parent task not found. Call search_tasks for valid IDs.",
  task_not_found: "Task not found. Call search_tasks for valid IDs.",
  due_time_without_date: "A due time needs a due date. Give dueDate too, or leave dueTime out.",
  recurrence_without_date: "A repeating task needs a due date. Give dueDate too.",
  recurrence_on_subtask: "A subtask cannot repeat. Leave recurrenceRule out.",
  recurrence_ends_before_start:
    "UNTIL of the recurrence rule is before the first day: the due date of a task, " +
    "the start of an event.",
  parent_is_subtask: "A subtask cannot have subtasks. Use a task without a parent as parent.",
  project_differs_from_parent:
    "A subtask is in the project of its parent and cannot be moved alone. Leave projectId out.",
  end_before_start: "The end is before the start. Give an end after it.",
  not_recurring:
    "This event does not repeat. Leave occurrenceDate out, and use scope single to change it.",
  not_an_occurrence:
    "The series has no occurrence on this date. Call list_events for its occurrenceDate values.",
  exceptions_without_occurrence:
    "Changed or cancelled occurrences would be lost. Ask the user, then call again with " +
    "dropChangedOccurrences: true.",
  too_many_exceptions:
    "This series has as many changed and cancelled occurrences as it can hold. " +
    "Change the whole series instead.",
  too_much_changed_text:
    "The changed occurrences of this series hold too much text. Use a shorter title or notes, " +
    "or change the whole series.",
  series_days_change:
    "This would change the first day of the series or its number of days. Ask the user, then " +
    "call again with moveSeries: true.",
  series_too_long: "An occurrence of a series may end at most 31 days after it starts.",
  task_completed:
    "The task is completed, so no time can be planned or focused for it. " +
    "Only the user can reopen it, in the app.",
  block_too_long: "A time block is at most 24 hours long.",
  break_with_task: "A break has no task. Leave taskId out, or use kind focus.",
  session_over: "The session is over already, so nothing was changed. Call get_focus_status.",
  session_active: "The session is still running or paused. Stop it first with stop_focus.",
  event_repeats:
    "This event repeats. Give the occurrenceDate of the occurrence, from list_events.",
  too_many_completions:
    "This series has as many completed occurrences as it can hold. Nothing was changed.",
  too_many_entries: "Too many entries. Ask for fewer days.",
};

export function explain({ reason, fields, problem, dates }: Invalid): string {
  // The user decides, so they need to know which.
  if (reason === "exceptions_without_occurrence" && dates?.length) {
    return (
      `Nothing was changed: the new series has no occurrence on ${dates.join(", ")}, so what ` +
      "was changed or cancelled on these dates would be lost. Ask the user, then call again " +
      "with dropChangedOccurrences: true."
    );
  }
  if (hints[reason]) return hints[reason];
  const names = fields?.length ? ` Check: ${fields.join(", ")}.` : "";
  if (problem) {
    return (
      `The recurrence rule is not accepted (${problem.replaceAll("_", " ")}). Use FREQ, ` +
      "optionally with INTERVAL, BYDAY (only weekly), BYMONTHDAY (only monthly) and UNTIL or COUNT."
    );
  }
  if (reason === "invalid_input") {
    // Names are the likely mistake.
    const wantsIds = fields?.some((field) => /^(projects?|tags?)(Ids?)?(\.|$)/.test(field));
    return `Invalid input.${names}${wantsIds ? " Use IDs from list_projects, not names." : ""}`;
  }
  return `Refused: ${reason.replaceAll("_", " ")}.${names}`;
}

type Refusal =
  | Invalid
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "conflict"; current: unknown };

/** For a change based on an old version: what is there now, so the agent can decide. */
export const conflictError = (current: { version: number }, advice = "") =>
  new ToolError(
    `It was changed in the meantime, so nothing was changed. Its present state: ${JSON.stringify(current)} ` +
      `${advice && `${advice} `}Check that your change still fits, then call again with version ${current.version}.`,
  );

/** For a present state that shows only the beginning of the notes. */
export const cutNotesAdvice = (current: object) =>
  "notesTruncated" in current && current.notesTruncated
    ? "Its notes are cut here: get_task gives all of them."
    : "";

/** The successful result of a service, or a `ToolError` that says why there is none. */
export function unwrap<Result extends { status: "ok" } | Refusal>(
  result: Result,
  { notFound = "Not found. Check the ID." } = {},
): Extract<Result, { status: "ok" }> {
  const found = result as { status: "ok" } | Refusal;
  switch (found.status) {
    case "ok":
      return result as Extract<Result, { status: "ok" }>;
    case "invalid":
      throw new ToolError(explain(found));
    case "not_found":
      throw new ToolError(notFound);
    case "forbidden":
      throw new ToolError("This is not allowed for an agent.");
    case "conflict": {
      const { version } = found.current as { version?: number };
      const now = version === undefined ? "" : ` Its version is now ${version}.`;
      throw new ToolError(`It was changed in the meantime.${now} Read it again, then retry.`);
    }
  }
}
