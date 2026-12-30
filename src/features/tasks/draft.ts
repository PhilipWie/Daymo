// What the dialog holds while the user types.
import { createTaskSchema } from "@/lib/task-input";
import type { TaskPriority } from "@/lib/task-values";

import type { TaskView } from "./types";

/** The values of the form fields. No date or time is an empty string. */
export type Draft = {
  title: string;
  notes: string;
  priority: TaskPriority;
  dueDate: string;
  dueTime: string;
};

export const emptyDraft: Draft = {
  title: "",
  notes: "",
  priority: "none",
  dueDate: "",
  dueTime: "",
};

export const toDraft = (task: TaskView): Draft => ({
  title: task.title,
  notes: task.notes,
  priority: task.priority,
  dueDate: task.dueDate ?? "",
  dueTime: task.dueTime ?? "",
});

const fields = Object.keys(emptyDraft) as (keyof Draft)[];

export const isChanged = (from: Draft, draft: Draft) =>
  fields.some((field) => from[field] !== draft[field]);

/**
 * After a change elsewhere: what the user changed stays, everything else shows
 * what the task has now. This is what saving on top will result in.
 */
export function rebase(from: Draft, draft: Draft, current: Draft): Draft {
  const result = { ...current };
  for (const field of fields) {
    if (draft[field] !== from[field]) Object.assign(result, { [field]: draft[field] });
  }
  // A time needs a date.
  if (!result.dueDate) result.dueTime = "";
  return result;
}

export type DraftError =
  | "titleRequired"
  | "titleTooLong"
  | "notesTooLong"
  | "invalidText"
  | "invalidDate"
  | "invalidTime"
  | "timeWithoutDate";
export type DraftErrors = Partial<Record<keyof Draft, DraftError>>;

/** The values for the service. */
function values(draft: Draft) {
  return { ...draft, dueDate: draft.dueDate || null, dueTime: draft.dueTime || null };
}

/** Checks with the schema that the service uses. */
export function checkDraft(draft: Draft): DraftErrors {
  const errors: DraftErrors = {};
  const result = createTaskSchema.safeParse(values(draft));
  for (const issue of result.error?.issues ?? []) {
    const field = issue.path[0] as keyof Draft;
    if (field === "title") {
      errors.title =
        issue.code === "too_big"
          ? "titleTooLong"
          : issue.code === "too_small"
            ? "titleRequired"
            : "invalidText";
    }
    if (field === "notes") errors.notes = issue.code === "too_big" ? "notesTooLong" : "invalidText";
    if (field === "dueDate") errors.dueDate = "invalidDate";
    if (field === "dueTime") errors.dueTime = "invalidTime";
  }
  if (draft.dueTime && !draft.dueDate) errors.dueTime = "timeWithoutDate";
  return errors;
}

export const createInput = (draft: Draft) => values(draft);

/** Only what differs, as the input of an update and as the new values in the list. */
export function changedValues(from: Draft, draft: Draft) {
  const all = values(draft);
  const changed = fields.filter((field) => from[field] !== draft[field]);
  return Object.fromEntries(changed.map((field) => [field, all[field]])) as Partial<
    ReturnType<typeof values>
  >;
}
