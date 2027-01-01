// From what was typed to the task that will be created: the parser's result,
// matched with the projects and tags that exist. Pure functions.
import {
  addTag,
  checkDraft,
  emptyDraft,
  foldName,
  tagNamed,
  type Draft,
} from "@/features/tasks/draft";
import { repeatFrom } from "@/lib/recurrence/repeat";
import type { ProjectView, TagView } from "@/features/tasks/types";
import type {
  parseQuickAdd,
  QuickAddKind,
  QuickAddRemoval,
  QuickAddResult,
} from "@/lib/quick-add";
import { isKnownTimeZone, today } from "@/lib/due-date";
import { defaultTimeZone } from "@/lib/time-zone";

export type Typed = {
  text: string;
  removed: readonly QuickAddRemoval[];
  /** When the text was last typed. "Now" for the parser, so that nothing moves by itself. */
  at: number;
};

export type Preview = {
  /** What "More details" and saving take. */
  draft: Draft;
  result: QuickAddResult;
  /** A name after "@" that no project has, or that an archived one has. */
  unknownProject?: { name: string; archived: boolean };
  /** Names of tags that will be created. */
  newTags: string[];
  /** Why it cannot be saved. */
  error?: "titleRequired" | "titleTooLong" | "invalidText" | "tooManyTags";
};

type Context = {
  parse: typeof parseQuickAdd;
  timeZone: string;
  projects: ProjectView[];
  tags: TagView[];
  /** The project that was open when quick add was, or `null` for the Inbox. */
  openProject: string | null;
  /** The present, for the Today view: a task without a date is due on that day. */
  dueOn?: Date;
};

export function preview({ text, removed, at }: Typed, context: Context): Preview {
  const { parse, projects, tags, openProject } = context;
  const timeZone = isKnownTimeZone(context.timeZone) ? context.timeZone : defaultTimeZone;
  const input = { text, now: new Date(at), timeZone };
  let result = parse({ ...input, removed });

  const named = (name: string, archived: boolean) =>
    projects.find((other) => other.archived === archived && foldName(other.name) === foldName(name));
  let project = result.project === null ? undefined : named(result.project, false);
  let unknownProject: Preview["unknownProject"];
  if (result.project !== null && !project) {
    unknownProject = { name: result.project, archived: !!named(result.project, true) };
    // Nothing is created for it, so its words stay in the title.
    const part = result.parts.find((other) => other.kind === "project")!;
    result = parse({ ...input, removed: [...removed, part.removal] });
    project = undefined;
  }

  const projectId = project?.id ?? projects.find((other) => other.id === openProject)?.id ?? "";
  const draft: Draft = {
    ...emptyDraft,
    title: result.title,
    priority: result.priority,
    dueDate: result.dueDate ?? (context.dueOn ? today(context.dueOn, timeZone) : ""),
    dueTime: result.dueTime ?? "",
    repeat: repeatFrom(result.recurrenceRule),
    projectId,
    tags: result.tags.reduce((chosen, name) => addTag(chosen, name, tags), [] as string[]),
  };
  const newTags = result.tags.filter((name) => !tagNamed(name, tags));

  const errors = checkDraft(draft, tags);
  const error: Preview["error"] = result.titleOverflow
    ? "titleTooLong"
    : errors.title
      ? (errors.title as "titleRequired" | "invalidText")
      : errors.tags
        ? "tooManyTags"
        : undefined;

  // "More details" keeps what does not fit, where it can be shortened.
  const title = result.titleOverflow ? `${result.title} ${result.titleOverflow}` : result.title;
  return { draft: { ...draft, title }, result, unknownProject, newTags, error };
}

export type Row = {
  kind: QuickAddKind;
  /**
   * The date, time, rule or priority as it is stored, or the name of the project
   * or tag. Empty for the Inbox.
   */
  value: string;
  /** A tag that will be created. */
  isNew?: boolean;
  /** What removing the row removes. Empty if no words of the text stand for it. */
  removals: QuickAddRemoval[];
};

/**
 * One row for everything in the draft that the text decides, and always one for
 * the project. A tag that was typed several times has one row for all of them.
 */
export function previewRows(
  { draft, result, newTags }: Preview,
  { projects, tags }: Pick<Context, "projects" | "tags">,
): Row[] {
  const rows: Row[] = [];
  const add = (kind: QuickAddKind, value: string) => {
    const removals = result.parts.filter((part) => part.kind === kind).map((part) => part.removal);
    rows.push({ kind, value, removals });
  };

  if (draft.dueDate) add("date", draft.dueDate);
  if (draft.dueTime) add("time", draft.dueTime);
  if (result.recurrenceRule) add("repeat", result.recurrenceRule);
  if (draft.priority !== "none") add("priority", draft.priority);
  add("project", projects.find((other) => other.id === draft.projectId)?.name ?? "");

  // By the same folding as `addTag`, so that no tag of the draft lacks its row.
  const byName = new Map<string, Row>();
  for (const part of result.parts) {
    if (part.kind !== "tag") continue;
    const key = foldName(part.value);
    const row = byName.get(key);
    if (row) {
      row.removals.push(part.removal);
      continue;
    }
    const known = tagNamed(part.value, tags);
    const name = newTags.find((other) => foldName(other) === key) ?? part.value;
    byName.set(key, {
      kind: "tag",
      value: known?.name ?? name,
      isNew: !known,
      removals: [part.removal],
    });
  }
  return [...rows, ...byName.values()];
}
