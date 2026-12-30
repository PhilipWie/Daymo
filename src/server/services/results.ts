// What the task, project and tag services answer. They return expected failures
// instead of throwing, so that every adapter can explain them.
import type { z } from "zod";

export type InvalidReason =
  /** The input does not match its schema. `fields` names the parts. */
  | "invalid_input"
  | "due_time_without_date"
  | "project_not_found"
  | "parent_not_found"
  | "parent_is_itself"
  /** Subtasks have no subtasks, so the parent must be a normal task. */
  | "parent_is_subtask"
  /** A task with subtasks cannot become a subtask. */
  | "has_subtasks"
  /** A subtask belongs to the project of its parent, another one was given. */
  | "project_differs_from_parent"
  /** The item to place after is not in the target list. */
  | "sibling_not_found"
  | "tag_not_found"
  /** `existingId` is the tag that has this name. */
  | "tag_exists";

export type NotFound = { status: "not_found" };
export type Invalid = {
  status: "invalid";
  reason: InvalidReason;
  fields?: string[];
  existingId?: string;
};
/** The item changed since the version that the caller expected. */
export type Conflict<T> = { status: "conflict"; current: T };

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

/** Validates input. The failure names the fields, never their values. */
export function parse<S extends z.ZodType>(
  schema: S,
  input: unknown,
): { data: z.output<S>; failure?: never } | { data?: never; failure: Invalid } {
  const result = schema.safeParse(input);
  if (result.success) return { data: result.data };
  const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  return { failure: invalid("invalid_input", { fields }) };
}
