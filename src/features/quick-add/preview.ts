// From what was typed to the task that will be created: the parser's result,
// matched with the projects and tags that exist. Pure functions.
import {
  addTag,
  checkDraft,
  cleanTagName,
  emptyDraft,
  tagNamed,
  type Draft,
} from "@/features/tasks/draft";
import { repeatFrom } from "@/features/tasks/repeat";
import type { ProjectView, TagView } from "@/features/tasks/types";
import type { parseQuickAdd, QuickAddRemoval, QuickAddResult } from "@/lib/quick-add";
import { isKnownTimeZone } from "@/lib/due-date";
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
};

const folded = (name: string) => cleanTagName(name).toUpperCase().toLowerCase();

export function preview({ text, removed, at }: Typed, context: Context): Preview {
  const { parse, projects, tags, openProject } = context;
  const timeZone = isKnownTimeZone(context.timeZone) ? context.timeZone : defaultTimeZone;
  const input = { text, now: new Date(at), timeZone };
  let result = parse({ ...input, removed });

  const named = (name: string, archived: boolean) =>
    projects.find((other) => other.archived === archived && folded(other.name) === folded(name));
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
    dueDate: result.dueDate ?? "",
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
