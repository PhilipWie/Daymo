// What the task, project and tag services answer. They return expected failures
// instead of throwing, so that every adapter can explain them.
import type { z } from "zod";

import type { RuleProblem } from "../../lib/recurrence/rule";
import { itemIdSchema } from "../../lib/task-input";

export type InvalidReason =
  /** The input does not match its schema. `fields` names the parts. */
  | "invalid_input"
  | "due_time_without_date"
  | "recurrence_without_date"
  /** Only a task without a parent can repeat. */
  | "recurrence_on_subtask"
  /** A repeating task cannot become a subtask. */
  | "recurring_task_to_subtask"
  /** The UNTIL of a new or changed rule is before the due date. */
  | "recurrence_ends_before_start"
  | "project_not_found"
  | "parent_not_found"
  | "parent_is_itself"
  /** Subtasks have no subtasks, so the parent must be a normal task. */
  | "parent_is_subtask"
  /** A task with subtasks cannot become a subtask. */
  | "has_subtasks"
  /** A subtask belongs to the project of its parent, another one was given. */
  | "project_differs_from_parent"
  /** An event cannot end before it starts. */
  | "end_before_start"
  /** Only a repeating event has occurrences. */
  | "not_recurring"
  | "not_an_occurrence"
  /**
   * The change would leave changed or cancelled occurrences, named in `dates`,
   * without an occurrence. Send it again with `dropExceptions` to remove them.
   */
  | "exceptions_without_occurrence"
  /** With `keepDays`: the new times are on other days than those of the series. */
  | "series_days_change"
  | "too_many_exceptions"
  | "too_much_changed_text"
  /** A repeating event is completed one occurrence at a time. */
  | "event_repeats"
  | "too_many_completions"
  /** An occurrence of a series may end at most `maxSeriesSpanDays` after it starts. */
  | "series_too_long"
  /** A range with more entries than `listEvents` gives. */
  | "too_many_entries"
  /** The item to place after is not in the target list. */
  | "sibling_not_found"
  | "tag_not_found"
  /** The task to plan time for does not exist or is in the trash. */
  | "task_not_found"
  /** No new time is planned for a completed task. */
  | "task_completed"
  /** A time block is at most 24 hours long. */
  | "block_too_long"
  /** A break has no task. */
  | "break_with_task"
  /** The focus session is completed or cancelled. */
  | "session_over"
  /** Only a session that is over can be removed. */
  | "session_active"
  /** The ID for a new subtask names a task already, or is there twice. */
  | "subtask_id_taken"
  /** Only what is in the trash can be deleted for good. */
  | "not_in_trash"
  /** It went into the trash with another item and is deleted with that one. */
  | "part_of_another_entry"
  /** `existingId` is the tag that has this name. */
  | "tag_exists";

export type NotFound = { status: "not_found" };
export type Invalid = {
  status: "invalid";
  reason: InvalidReason;
  fields?: string[];
  existingId?: string;
  /** Dates of occurrences. */
  dates?: string[];
  /** Why a recurrence rule was not accepted. */
  problem?: RuleProblem;
};
/** The item changed since the version that the caller expected. */
export type Conflict<T> = { status: "conflict"; current: T };

/** This actor is not allowed to do it. */
export type Forbidden = { status: "forbidden" };

export type ReadResult<T> = { status: "ok"; value: T } | NotFound | Invalid;

export type Outcome<T> = { status: "ok"; value: T } | NotFound | Invalid | Conflict<T>;
/** `changeId` names the audit rows of this action. It is null if nothing changed. */
export type WriteResult<T> =
  | { status: "ok"; value: T; changeId: string | null }
  | NotFound
  | Invalid
  | Conflict<T>;

export const ok = <T>(value: T) => ({ status: "ok" as const, value });
export const notFound: NotFound = { status: "not_found" };
export const invalid = (reason: InvalidReason, more?: Partial<Invalid>): Invalid => ({
  status: "invalid",
  reason,
  ...more,
});

// Unknown keys come from the caller, so their number and length are limited.
const MAX_FIELDS = 10;
const MAX_FIELD_LENGTH = 50;

function fieldNames(issues: z.core.$ZodIssue[]): string[] {
  return issues.flatMap((issue) => {
    // No alternative of a union matched: the fields of all of them, whose paths
    // begin at the union, or the field that is the union.
    if (issue.code === "invalid_union") {
      const inner = issue.errors.flatMap(fieldNames);
      return (inner.length ? inner : [""])
        .map((name) => [...issue.path, name].filter((part) => part !== "").join("."))
        .filter(Boolean);
    }
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((key) => [...issue.path, key].join("."));
    }
    return issue.path.length > 0 ? [issue.path.join(".")] : [];
  });
}

const ruleProblem = (issues: z.core.$ZodIssue[]): RuleProblem | undefined =>
  issues.map((issue) => (issue.code === "custom" ? issue.params?.recurrence : null)).find(Boolean);

/** Validates input. The failure names the fields, never their values. */
export function parse<S extends z.ZodType>(
  schema: S,
  input: unknown,
): { data: z.output<S>; failure?: never } | { data?: never; failure: Invalid } {
  const result = schema.safeParse(input);
  if (result.success) return { data: result.data };
  const names = fieldNames(result.error.issues).map((name) => name.slice(0, MAX_FIELD_LENGTH));
  const fields = [...new Set(names)].slice(0, MAX_FIELDS);
  const problem = ruleProblem(result.error.issues);
  return { failure: invalid("invalid_input", { fields, ...(problem && { problem }) }) };
}

/** Validates the ID of an item and the input for it. A wrong ID is reported first. */
export function parseTarget<S extends z.ZodType>(
  schema: S,
  id: string,
  input: unknown,
):
  | { itemId: string; data: z.output<S>; failure?: never }
  | { itemId?: never; data?: never; failure: Invalid } {
  const item = parse(itemIdSchema, id);
  if (item.failure) return { failure: item.failure };
  const { data, failure } = parse(schema, input);
  return failure ? { failure } : { itemId: item.data, data };
}
