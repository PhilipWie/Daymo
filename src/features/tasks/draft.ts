// What the dialog holds while the user types.
import { createTaskSchema, maxTagsPerTask } from "@/lib/task-input";
import type { TaskPriority } from "@/lib/task-values";

import type { TagView, TaskView } from "./types";

/** The values of the form fields. No date, time or project is an empty string. */
export type Draft = {
  title: string;
  notes: string;
  priority: TaskPriority;
  dueDate: string;
  dueTime: string;
  projectId: string;
  /** IDs, and `new:` with a name for a tag that does not exist yet. Sorted. */
  tags: string[];
  /** Typed into the tag field, not chosen yet. */
  tagText: string;
  /** Of a new task. Those of a saved one are changed one by one. */
  subtasks: { id: string; title: string }[];
  /** Typed into the field for subtasks of a new task, not added yet. */
  subtaskText: string;
};

export const emptyDraft: Draft = {
  title: "",
  notes: "",
  priority: "none",
  dueDate: "",
  dueTime: "",
  projectId: "",
  tags: [],
  tagText: "",
  subtasks: [],
  subtaskText: "",
};

export const toDraft = (task: TaskView): Draft => ({
  ...emptyDraft,
  title: task.title,
  notes: task.notes,
  priority: task.priority,
  dueDate: task.dueDate ?? "",
  dueTime: task.dueTime ?? "",
  projectId: task.projectId ?? "",
  tags: [...task.tags].sort(),
});

/** The fields that a saved task has. */
const taskFields = [
  "title",
  "notes",
  "priority",
  "dueDate",
  "dueTime",
  "projectId",
  "tags",
] as const;
type TaskField = (typeof taskFields)[number];
const fields = Object.keys(emptyDraft) as (keyof Draft)[];

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export const isChanged = (from: Draft, draft: Draft) =>
  fields.some((field) => !same(from[field], draft[field]));

const newTag = "new:";
export const newTagKey = (name: string) => `${newTag}${name}`;
export const cleanTagName = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ");
// Close to the case folding of the database, which has the last word.
const folded = (name: string) => cleanTagName(name).toUpperCase().toLowerCase();

export const tagNamed = (name: string, known: TagView[]) =>
  known.find((tag) => folded(tag.name) === folded(name));

/** What to show for an entry of `Draft.tags`, or nothing for a deleted tag. */
export const tagLabel = (key: string, known: TagView[]) =>
  key.startsWith(newTag) ? key.slice(newTag.length) : known.find((tag) => tag.id === key)?.name;

/** Adds the tag with this name, the existing one if there is one. */
export function addTag(tags: string[], name: string, known: TagView[]): string[] {
  const clean = cleanTagName(name);
  if (!clean) return tags;
  const key = tagNamed(clean, known)?.id ?? newTagKey(clean);
  const has = tags.some(
    (other) => other === key || folded(tagLabel(other, known) ?? "") === folded(clean),
  );
  return has ? tags : [...tags, key].sort();
}

/** New tags that exist meanwhile, such as after a save, get their ID. */
export function resolveTags(tags: string[], known: TagView[]): string[] {
  const keys = tags.map((key) =>
    key.startsWith(newTag) ? (tagNamed(key.slice(newTag.length), known)?.id ?? key) : key,
  );
  return [...new Set(keys)].sort();
}

/** The tags as the service takes them, without deleted ones. */
export function tagInput(tags: string[], known: TagView[]) {
  const keys = resolveTags(tags, known);
  return {
    tagIds: keys.filter(
      (key) => !key.startsWith(newTag) && known.some((tag) => tag.id === key),
    ),
    tagNames: keys.filter((key) => key.startsWith(newTag)).map((key) => key.slice(newTag.length)),
  };
}

/** Takes what was typed but not chosen or added along, before saving. */
export function settle(draft: Draft, known: TagView[], id: () => string): Draft {
  const title = draft.subtaskText.trim();
  return {
    ...draft,
    tags: addTag(draft.tags, draft.tagText, known),
    tagText: "",
    subtasks: title ? [...draft.subtasks, { id: id(), title }] : draft.subtasks,
    subtaskText: "",
  };
}

/**
 * After a change elsewhere: what the user changed stays, everything else shows
 * what the task has now. This is what saving on top will result in.
 */
export function rebase(from: Draft, draft: Draft, current: Draft): Draft {
  const { tagText, subtasks, subtaskText } = draft;
  const result = { ...current, tagText, subtasks, subtaskText };
  for (const field of taskFields) {
    if (!same(draft[field], from[field])) Object.assign(result, { [field]: draft[field] });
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
  | "timeWithoutDate"
  | "tagTooLong"
  | "tooManyTags"
  | "subtaskTooLong"
  | "tooManySubtasks";
export type DraftErrors = Partial<Record<keyof Draft, DraftError>>;

/** The values for the service. */
function values(draft: Draft) {
  const { title, notes, priority, dueDate, dueTime, projectId } = draft;
  return {
    title,
    notes,
    priority,
    dueDate: dueDate || null,
    dueTime: dueTime || null,
    projectId: projectId || null,
  };
}

/** The input to create the task, with its tags and subtasks. */
export const createInput = (draft: Draft, known: TagView[]) => ({
  ...values(draft),
  ...tagInput(draft.tags, known),
  subtasks: draft.subtasks,
});

/** Checks with the schema that the service uses. */
export function checkDraft(draft: Draft, known: TagView[] = []): DraftErrors {
  const errors: DraftErrors = {};
  const input = createInput(draft, known);
  const result = createTaskSchema.safeParse(input);
  for (const issue of result.error?.issues ?? []) {
    const field = issue.path[0];
    const tooBig = issue.code === "too_big";
    if (field === "title") {
      errors.title = tooBig
        ? "titleTooLong"
        : issue.code === "too_small"
          ? "titleRequired"
          : "invalidText";
    }
    if (field === "notes") errors.notes = tooBig ? "notesTooLong" : "invalidText";
    if (field === "dueDate") errors.dueDate = "invalidDate";
    if (field === "dueTime") errors.dueTime = "invalidTime";
    if (field === "tagNames") {
      errors.tags = issue.path.length === 1 ? "tooManyTags" : tooBig ? "tagTooLong" : "invalidText";
    }
    if (field === "subtasks") {
      errors.subtasks =
        issue.path.length === 1 ? "tooManySubtasks" : tooBig ? "subtaskTooLong" : "invalidText";
    }
  }
  if (input.tagIds.length + input.tagNames.length > maxTagsPerTask) errors.tags = "tooManyTags";
  if (draft.dueTime && !draft.dueDate) errors.dueTime = "timeWithoutDate";
  return errors;
}

/** The draft as the server stores it, to compare it with what comes back. */
export const sentDraft = (draft: Draft): Draft => ({
  ...draft,
  title: draft.title.trim(),
  dueTime: draft.dueDate ? draft.dueTime : "",
});

/**
 * Whether the task differs from what the user saw only by what this page sent
 * without getting an answer: each field has the old value or one that was sent.
 * A new task has no old values.
 */
export function isOwnChange(
  from: Draft | null,
  sent: Draft[],
  current: Draft,
  known: TagView[] = [],
): boolean {
  const value = (draft: Draft, field: TaskField) =>
    field === "tags" ? resolveTags(draft.tags, known) : draft[field];
  return (
    sent.length > 0 &&
    taskFields.every(
      (field) =>
        (from && same(value(current, field), value(from, field))) ||
        sent.some((draft) => same(value(draft, field), value(current, field))),
    )
  );
}

/**
 * Only what differs, as the input of an update and as the new values in the
 * list. A field that was sent with another value and got no answer counts too:
 * the server may have it, even if the user has changed it back since.
 */
export function changedValues(from: Draft, draft: Draft, lost: Draft[] = [], known: TagView[] = []) {
  const changed = taskFields.filter((field) =>
    [draft, ...lost].some((other) => !same(other[field], from[field])),
  );
  const all = values(draft);
  const input: Partial<ReturnType<typeof values> & ReturnType<typeof tagInput>> = {};
  const view: Partial<TaskView> = {};
  for (const field of changed) {
    if (field === "tags") {
      Object.assign(input, tagInput(draft.tags, known));
      view.tags = resolveTags(draft.tags, known);
    } else {
      Object.assign(input, { [field]: all[field] });
      Object.assign(view, { [field]: all[field] });
    }
  }
  return { input, view };
}
