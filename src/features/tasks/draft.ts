// What the dialog holds while the user types.
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { parseRule, type RuleProblem } from "@/lib/recurrence/rule";
import { createTaskSchema, maxTagsPerTask } from "@/lib/task-input";
import type { TaskPriority } from "@/lib/task-values";

import { fieldOfProblem, noRepeat, repeatFrom, ruleOf, type Repeat } from "@/lib/recurrence/repeat";
import type { TagView, TaskView } from "./types";

/** The values of the form fields. No date, time or project is an empty string. */
export type Draft = {
  title: string;
  notes: string;
  priority: TaskPriority;
  dueDate: string;
  dueTime: string;
  /** Whole days instead of a time, with a last day if there is more than one. */
  wholeDay: boolean;
  lastDate: string;
  /** In minutes, as typed. */
  estimateMinutes: string;
  repeat: Repeat;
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
  wholeDay: false,
  lastDate: "",
  estimateMinutes: "",
  repeat: noRepeat,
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
  // A task with a day and no time takes the whole day.
  wholeDay: !!task.dueDate && !task.dueTime,
  lastDate: task.lastDate ?? "",
  estimateMinutes: task.estimateMinutes ? String(task.estimateMinutes) : "",
  repeat: repeatFrom(task.recurrenceRule),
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
  "lastDate",
  "estimateMinutes",
  "repeat",
  "projectId",
  "tags",
] as const;
type TaskField = (typeof taskFields)[number];
// The switch for whole days alone changes nothing: its days and time do.
const fields = (Object.keys(emptyDraft) as (keyof Draft)[]).filter((field) => field !== "wholeDay");

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What counts of a field: the repetition is its rule, not the hidden fields. */
const valueOf = (draft: Draft, field: keyof Draft) =>
  field === "repeat" ? ruleOf(draft.repeat) : draft[field];

/**
 * Whether saving these values for all dates makes the series count from the day
 * that the form shows: with another rule, day or last day.
 */
export const countsAnew = (
  input: { recurrenceRule?: unknown; dueDate?: unknown; lastDate?: unknown },
  draft: Draft,
) =>
  input.recurrenceRule !== undefined ||
  input.dueDate !== undefined ||
  // A time takes the place of the last day, which is no other last day.
  (input.lastDate !== undefined && !draft.dueTime);

/** The date that the series counts from, for the words of its rule. */
export function seriesStart(base: TaskView | null, draft: Draft): string {
  // As `countsAnew` of what would be saved.
  const kept =
    ruleOf(draft.repeat) === base?.recurrenceRule &&
    draft.dueDate === base?.dueDate &&
    (!!draft.dueTime || values(draft).lastDate === (base?.lastDate ?? null));
  return (kept && base?.recurrenceStart) || draft.dueDate;
}

export const isChanged = (from: Draft, draft: Draft) =>
  fields.some((field) => !same(valueOf(from, field), valueOf(draft, field)));

const newTag = "new:";
export const newTagKey = (name: string) => `${newTag}${name}`;
export const cleanTagName = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ");
// Close to the case folding of the database, which has the last word.
export const foldName = (name: string) => cleanTagName(name).toUpperCase().toLowerCase();

export const tagNamed = (name: string, known: TagView[]) =>
  known.find((tag) => foldName(tag.name) === foldName(name));

/** What to show for an entry of `Draft.tags`, or nothing for a deleted tag. */
export const tagLabel = (key: string, known: TagView[]) =>
  key.startsWith(newTag) ? key.slice(newTag.length) : known.find((tag) => tag.id === key)?.name;

/** Adds the tag with this name, the existing one if there is one. */
export function addTag(tags: string[], name: string, known: TagView[]): string[] {
  const clean = cleanTagName(name);
  if (!clean) return tags;
  const key = tagNamed(clean, known)?.id ?? newTagKey(clean);
  const has = tags.some(
    (other) => other === key || foldName(tagLabel(other, known) ?? "") === foldName(clean),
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
export function rebase(from: Draft, draft: Draft, current: Draft, lost: Draft[] = []): Draft {
  const { tagText, subtasks, subtaskText } = draft;
  const result = { ...current, tagText, subtasks, subtaskText };
  for (const field of taskFields) {
    // Also what was sent and then changed back.
    if ([draft, ...lost].some((other) => !same(valueOf(other, field), valueOf(from, field)))) {
      Object.assign(result, { [field]: draft[field] });
    }
  }
  // Of a series, another date can be shown now: a last day that the user chose
  // moves with the first, so that the number of days stays.
  const { dueDate, lastDate } = draft;
  const moved = result.dueDate && dueDate && result.dueDate !== dueDate;
  if (moved && lastDate && result.lastDate === lastDate && ruleOf(from.repeat)) {
    result.lastDate = addDays(result.dueDate, daysBetween(dueDate, lastDate)) ?? lastDate;
  }
  // A time and a repetition need a date.
  if (!result.dueDate) Object.assign(result, { dueTime: "", lastDate: "", repeat: noRepeat });
  result.wholeDay = !!result.lastDate || (draft.wholeDay && !result.dueTime);
  return result;
}

export type DraftError =
  | "titleRequired"
  | "titleTooLong"
  | "notesTooLong"
  | "invalidText"
  | "invalidDate"
  | "invalidTime"
  | "invalidEstimate"
  | "timeWithoutDate"
  | "lastBeforeFirst"
  | "repeatWithoutDate"
  | "endsBeforeStart"
  | `rule.${RuleProblem}`
  | "tagTooLong"
  | "tooManyTags"
  | "subtaskTooLong"
  | "tooManySubtasks";
/** A field of the form. The repetition has several. */
export type FieldName = keyof Draft | "every" | "weekdays" | "monthDay" | "until" | "count";
export type DraftErrors = Partial<Record<FieldName, DraftError>>;

/** Null without one. Not a number if the text is none. */
const minutesOf = (text: string) =>
  text.trim() ? (/^\d+$/.test(text.trim()) ? Number(text) : NaN) : null;

/** The values for the service. */
function values(draft: Draft) {
  const { title, notes, priority, dueDate, dueTime, projectId } = draft;
  return {
    title,
    notes,
    priority,
    dueDate: dueDate || null,
    dueTime: dueTime || null,
    // One day alone has no last day.
    lastDate:
      dueDate && draft.wholeDay && draft.lastDate !== dueDate ? draft.lastDate || null : null,
    estimateMinutes: minutesOf(draft.estimateMinutes),
    // Without a date there is nothing to repeat.
    recurrenceRule: dueDate ? ruleOf(draft.repeat) : null,
    projectId: projectId || null,
  };
}

/** The input to create the task, with its tags and subtasks. */
export function createInput(draft: Draft, known: TagView[]) {
  const { estimateMinutes, ...rest } = values(draft);
  return {
    ...rest,
    ...(estimateMinutes !== null && { estimateMinutes }),
    // A rule that the form cannot show was never accepted as input.
    ...(draft.repeat.mode === "other" && { recurrenceRule: null }),
    ...tagInput(draft.tags, known),
    subtasks: draft.subtasks,
  };
}

/** A new task as it is shown until the server has it. */
export function pendingTask(
  input: ReturnType<typeof createInput> & { id: string },
  draft: Draft,
  known: TagView[],
): TaskView {
  const { id, notes, priority, dueDate, dueTime, projectId, estimateMinutes } = input;
  const view: TaskView = {
    id,
    title: input.title.trim(),
    notes,
    priority,
    dueDate,
    dueTime,
    lastDate: input.lastDate,
    estimateMinutes,
    recurrenceRule: input.recurrenceRule,
    recurrenceStart: input.recurrenceRule && dueDate,
    projectId,
    parentId: null,
    tags: resolveTags(draft.tags, known),
    status: "open",
    position: Number.MAX_SAFE_INTEGER,
    createdAt: new Date().toISOString(),
    version: 1,
    pending: true,
    subtasks: [],
  };
  view.subtasks = draft.subtasks.map((subtask, index) => ({
    ...view,
    ...subtask,
    notes: "",
    priority: "none",
    dueDate: null,
    dueTime: null,
    lastDate: null,
    estimateMinutes: null,
    recurrenceRule: null,
    recurrenceStart: null,
    tags: [],
    parentId: id,
    position: index + 1,
    subtasks: [],
  }));
  return view;
}

/** Checks with the schema that the service uses. `from` is the saved task. */
export function checkDraft(draft: Draft, known: TagView[] = [], from?: Draft): DraftErrors {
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
    if (field === "lastDate") errors.lastDate = "invalidDate";
    if (field === "estimateMinutes") errors.estimateMinutes = "invalidEstimate";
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
  if (input.lastDate && draft.dueDate && input.lastDate < draft.dueDate) {
    errors.lastDate = "lastBeforeFirst";
  }
  const rule = draft.repeat.mode === "other" ? null : ruleOf(draft.repeat);
  if (rule) {
    const parsed = parseRule(rule);
    if ("problem" in parsed) errors[fieldOfProblem(parsed.problem)] = `rule.${parsed.problem}`;
    if (!draft.dueDate) errors.dueDate = "repeatWithoutDate";
    // As the service: only a new or changed rule, or one that starts again.
    const begins = !from || ruleOf(from.repeat) !== rule || draft.dueDate !== from.dueDate;
    const until = "rule" in parsed ? parsed.rule.until : null;
    if (begins && until && draft.dueDate && until < draft.dueDate) errors.until = "endsBeforeStart";
  }
  return errors;
}

/** The draft as the server stores it, to compare it with what comes back. */
export const sentDraft = (draft: Draft): Draft => ({
  ...draft,
  title: draft.title.trim(),
  dueTime: draft.dueDate ? draft.dueTime : "",
  lastDate: values(draft).lastDate ?? "",
  repeat: draft.dueDate ? draft.repeat : noRepeat,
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
    field === "tags" ? resolveTags(draft.tags, known) : valueOf(draft, field);
  return (
    sent.length > 0 &&
    taskFields.every(
      (field) =>
        (from && same(value(current, field), value(from, field))) ||
        sent.some((draft) => same(value(draft, field), value(current, field))),
    )
  );
}

/** Whether the task has all that the user changed, here or in a lost attempt. */
export function hasAll(
  from: Draft,
  sent: Draft[],
  draft: Draft,
  current: Draft,
  known: TagView[] = [],
): boolean {
  const value = (other: Draft, field: TaskField) =>
    field === "tags" ? resolveTags(other.tags, known) : valueOf(other, field);
  return taskFields.every(
    (field) =>
      [draft, ...sent].every((other) => same(value(other, field), value(from, field))) ||
      same(value(current, field), value(sentDraft(draft), field)),
  );
}

/**
 * Only what differs, as the input of an update and as the new values in the
 * list. A field that was sent with another value and got no answer counts too:
 * the server may have it, even if the user has changed it back since.
 */
export function changedValues(
  from: Draft,
  draft: Draft,
  lost: Draft[] = [],
  known: TagView[] = [],
) {
  const changed = taskFields.filter((field) =>
    [draft, ...lost].some((other) => !same(valueOf(other, field), valueOf(from, field))),
  );
  const all = values(draft);
  const input: Partial<ReturnType<typeof values> & ReturnType<typeof tagInput>> = {};
  const view: Partial<TaskView> = {};
  for (const field of changed) {
    if (field === "tags") {
      Object.assign(input, tagInput(draft.tags, known));
      view.tags = resolveTags(draft.tags, known);
    } else if (field === "repeat") {
      const rule = all.recurrenceRule;
      // A rule that the form cannot show stays, unless the date goes.
      if (draft.repeat.mode === "other" && rule) continue;
      input.recurrenceRule = rule;
      view.recurrenceRule = rule;
      view.recurrenceStart = rule && draft.dueDate;
    } else {
      Object.assign(input, { [field]: all[field] });
      Object.assign(view, { [field]: all[field] });
    }
  }
  return { input, view };
}
