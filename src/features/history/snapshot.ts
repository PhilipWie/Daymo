// The history as the browser gets it, in the words of the user, only on the server.
import { getLocale, getTranslations } from "next-intl/server";

import { today } from "@/lib/due-date";
import type { FocusKind, FocusStatus } from "@/lib/focus";
import {
  formatDateTime,
  formatNumber,
  formatPlainDate,
  formatPlainTime,
  formatTime,
} from "@/lib/format";
import type { Locale } from "@/lib/locale";
import { colorName } from "@/lib/project-colors";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import type { AuditedEntity } from "@/lib/task-values";
import { authorOf } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import { listHistory, type HistoryEntry, type HistoryItem } from "@/server/services/history";
import type { Ref } from "@/server/services/history-values";
import type { ItemConflict, UndoResult } from "@/server/services/undo";
import { getUserTimeZone } from "@/server/services/user-settings";

import {
  maxPages,
  pageSize,
  type ConflictView,
  type EntryView,
  type FieldView,
  type HistorySnapshot,
  type UndoView,
} from "./types";

async function words(session: Session) {
  const locale = (await getLocale()) as Locale;
  const timeZone = await getUserTimeZone(session);
  const t = await getTranslations("History");
  const task = await getTranslations("Tasks");
  const project = await getTranslations("Projects");
  const recurrence = await getTranslations("Recurrence");

  const time = (instant: Date) => formatDateTime(instant, { locale, timeZone });
  const duration = (seconds: number) =>
    t("value.duration", { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
  const actor = ({ actor, tokenName }: Pick<HistoryEntry, "actor" | "tokenName">) =>
    actor === "mcp" && tokenName
      ? t("actor.agentNamed", { name: tokenName })
      : t(`actor.${actor}`);

  /** When a change was made. The browser says "today" and "yesterday" itself. */
  function day(instant: Date) {
    const date = today(instant, timeZone);
    const dayLabel = formatPlainDate(date, {
      locale,
      options: { weekday: "long", day: "numeric", month: "long", year: "numeric" },
    });
    return { day: date, dayLabel, timeLabel: formatTime(instant, { locale, timeZone }) };
  }

  const date = (value: string) => formatPlainDate(value, { locale });

  /** One line for each date, at most a few and then a count. */
  function occurrenceLines(found: ReturnType<typeof occurrencesOf>) {
    const named = found.slice(0, NAMED_DATES);
    const lines = named.map((one) =>
      t("value.occurrence", { date: date(one.date), what: one.what }),
    );
    const rest = found.length - named.length;
    if (rest > 0) lines.push(t("value.moreDates", { count: rest }));
    return lines.join("\n") || t("value.none");
  }

  /** Of a series: whether each date that a change touched is completed. */
  function completionLines(dates: string[], completions: unknown) {
    const done = (completions ?? {}) as Record<string, string>;
    const lines = dates.slice(0, NAMED_DATES).map((one) =>
      t("value.completion", { date: date(one), what: done[one] ? "completed" : "open" }),
    );
    const rest = dates.length - NAMED_DATES;
    if (rest > 0) lines.push(t("value.moreDates", { count: rest }));
    return lines.join("\n") || t("value.none");
  }

  /** A value of a field, never a raw key or ID. */
  function value(field: string, raw: unknown): string {
    if (raw === null || raw === undefined || raw === "" || (Array.isArray(raw) && !raw.length)) {
      return field === "projectId" ? task("inbox") : t("value.none");
    }
    const name = (ref: Ref) => ref.name ?? t("value.missing");
    switch (field) {
      case "projectId":
      case "parentId":
        return name(raw as Ref);
      case "tagIds":
        return (raw as Ref[]).map(name).join(", ");
      case "priority":
        return task(`priority.${raw as "none" | "low" | "medium" | "high"}`);
      case "status":
        return t(raw === "completed" ? "value.completed" : "value.open");
      case "dueDate":
      case "recurrenceStart":
      case "lastDate":
      case "startDate":
      case "endDate":
        return formatPlainDate(String(raw), { locale });
      case "startsAt":
      case "endsAt":
      case "startedAt":
      case "pausedAt":
      case "endedAt":
        return time(new Date(String(raw)));
      case "allDay":
        return t(raw ? "value.yes" : "value.no");
      case "dueTime":
        return formatPlainTime(String(raw), { locale });
      case "exceptions":
        return occurrenceLines(occurrencesOf({}, raw));
      case "recurrenceRule": {
        const rule = describeRule(String(raw), null);
        return rule ? recurrenceText(rule, recurrence, locale) : t("value.ownRule");
      }
      case "color":
        return project(`color.${colorName(String(raw))}`);
      case "estimateMinutes":
        return t("value.minutes", { count: Number(raw) });
      case "plannedSeconds":
        return duration(Number(raw));
      case "pausedMs":
        return duration(Math.floor(Number(raw) / 1000));
      case "kind":
        return t(`value.sessionKind.${raw as FocusKind}`);
      case "sessionStatus":
        return t(`value.sessionStatus.${raw as FocusStatus}`);
      default:
        return typeof raw === "number" ? formatNumber(raw, { locale }) : String(raw);
    }
  }

  const fields = new Set([
    "title",
    "name",
    "notes",
    "priority",
    "status",
    "dueDate",
    "dueTime",
    "lastDate",
    "projectId",
    "parentId",
    "tagIds",
    "estimateMinutes",
    "recurrenceRule",
    "recurrenceStart",
    "color",
    "allDay",
    "startsAt",
    "startsAtYours",
    "endsAt",
    "endsAtYours",
    "startDate",
    "endDate",
    "timezone",
    "exceptions",
    "completions",
    "kind",
    "plannedSeconds",
    "startedAt",
    "pausedAt",
    "pausedMs",
    "endedAt",
  ]);
  const label = (field: string) => t(`field.${fields.has(field) ? field : "other"}` as "field.other");

  /**
   * The line of a conflict. Fields that the database sets are said as what they
   * mean, and `null` is one that cannot be said.
   */
  function conflictLine(field: string, written: unknown, current: unknown) {
    if (field === "completions") {
      const dates = datesOf(written, current);
      return {
        label: label(field),
        written: completionLines(dates, written),
        current: completionLines(dates, current),
      };
    }
    const line = (name: string, say: (raw: unknown) => string) => ({
      label: name,
      written: say(written),
      current: say(current),
    });
    switch (field) {
      case "deletedAt":
        return line(t("field.deletedAt"), (raw) => t(raw ? "value.inTrash" : "value.notInTrash"));
      case "archivedAt":
        return line(t("field.archivedAt"), (raw) => t(raw ? "value.yes" : "value.no"));
      case "completedAt": {
        const at = (options: Intl.DateTimeFormatOptions) =>
          line(t("field.completedAt"), (raw) =>
            raw
              ? formatDateTime(new Date(String(raw)), { locale, timeZone, options })
              : t("value.notCompleted"),
          );
        const short = at({ dateStyle: "medium", timeStyle: "short" });
        // Completed again within the same minute.
        return short.written === short.current
          ? at({ dateStyle: "medium", timeStyle: "medium" })
          : short;
      }
      default:
        return fields.has(field) ? line(label(field), (raw) => value(field, raw)) : null;
    }
  }

  function conflict({ kind, id, title, fields: changed }: ItemConflict): ConflictView {
    const lines = inOrder(kind, changed).flatMap(({ field, written, current }) => {
      const line = conflictLine(field, written, current);
      // "In the trash" on both sides explains nothing, as of a task that was
      // trashed a second time.
      const empty =
        (field === "deletedAt" || field === "archivedAt") && line?.written === line?.current;
      return line && !empty ? [line] : [];
    });
    return {
      id,
      title,
      fields: lines,
      ...(lines.length === 0 && { note: t("conflict.changed") }),
    };
  }

  return {
    t,
    locale,
    timeZone,
    time,
    day,
    actor,
    value,
    label,
    conflict,
    date,
    occurrenceLines,
    completionLines,
  };
}

/** As many dates of occurrences as are named before the rest is counted. */
const NAMED_DATES = 5;

type Exceptions = Record<string, { cancelled?: boolean }>;

/** The dates that either of two objects by date names, in order. */
const datesOf = (before: unknown, after: unknown) =>
  [...new Set([before, after].flatMap((each) => Object.keys(each ?? {})))].sort();

/** What a change did to the occurrence on each date that it touched. */
function occurrencesOf(before: unknown, after: unknown) {
  const [old, now] = [(before ?? {}) as Exceptions, (after ?? {}) as Exceptions];
  return datesOf(old, now).map((date) => ({
    date,
    what: !now[date] ? "reset" : now[date].cancelled ? "cancelled" : "changed",
  }));
}

// The order in which the fields of an event make sense.
const eventOrder = [
  "title",
  "allDay",
  "startDate",
  "startsAt",
  "endDate",
  "endsAt",
  "timezone",
  "notes",
  "recurrenceRule",
  "exceptions",
  "completedAt",
  "completions",
];

const sessionOrder = [
  "kind",
  "status",
  "plannedSeconds",
  "startedAt",
  "pausedAt",
  "pausedMs",
  "endedAt",
];

/** The fields of an item as they are listed. Those of other kinds stay as they come. */
function inOrder<T extends { field: string }>(kind: AuditedEntity, fields: T[]): T[] {
  const order = kind === "focus_session" ? sessionOrder : eventOrder;
  if (!["event", "time_block", "focus_session"].includes(kind)) return fields;
  // What is not named here, such as the trash, comes last.
  const rank = ({ field }: T) => (order.indexOf(field) + 1 || order.length + 1);
  return [...fields].sort((a, b) => rank(a) - rank(b));
}

type Words = Awaited<ReturnType<typeof words>>;

/** Only its place in a list changed. */
const onlyReordered = (item: HistoryItem) =>
  item.reordered && item.fields.every(({ field }) => field !== "projectId" && field !== "parentId");

/**
 * What happened to one item, with its title. `items` are those of its change,
 * which tell whether a repeating task made or took back its next occurrence.
 */
function sentence({ t, date }: Words, item: HistoryItem, items: HistoryItem[]): string {
  const { kind, title, action, session } = item;
  // Also without a task, so not by the title. What happened shows in the status.
  if (session) {
    const happened = {
      create: ["running", "paused"].includes(session.status) ? "started" : "returned",
      complete: "finished",
      delete: "removed",
      update: { running: "resumed", paused: "paused", cancelled: "cancelled" },
    } as Record<string, string | Record<string, string>>;
    // Deleting its task for good changes a session without changing its status.
    const same = action === "update" && !item.fields.some(({ field }) => field === "status");
    const found = (!same && happened[action]) || "changed";
    return t("didSession", {
      session: session.kind,
      what: typeof found === "string" ? found : (found[session.status] ?? "changed"),
      titled: title === null ? "no" : "yes",
      title: title ?? "",
    });
  }
  const along = (other: string) => items.some((one) => one.action === other);
  if (item.occurrence && title !== null) {
    if ((action === "create" || action === "restore") && along("complete")) {
      return t("nextCreated", { title });
    }
    if (action === "trash" && along("reopen")) return t("nextWithdrawn", { title });
  }
  const what = action === "move" && onlyReordered(item) ? "reorder" : action;
  if (title === null) {
    return action === "delete"
      ? t("deletedForGood", { kind })
      : t("untitled", { kind, action: what });
  }
  // Only one occurrence of a series changed: say which and how.
  const only = (field: string) => item.fields.find((one) => one.field === field);
  const [exceptions, completions] = [only("exceptions"), only("completions")];
  const byDate = [exceptions, completions].filter(Boolean).length;
  if (kind === "event" && byDate > 0 && byDate === item.fields.length) {
    const ticked = completions ? datesOf(completions.before, completions.after) : [];
    if (exceptions) {
      const [one, ...others] = occurrencesOf(exceptions.before, exceptions.after);
      // Cancelling an occurrence takes its completion along.
      if (action === "update" && one && !others.length && ticked.every((on) => on === one.date)) {
        return t("didOccurrence", { title, date: date(one.date), what: one.what });
      }
    } else if (ticked.length === 1) {
      const done = !!(completions!.after as Record<string, string> | null)?.[ticked[0]!];
      const what = done ? "completed" : "reopened";
      return t("didOccurrence", { title, date: date(ticked[0]!), what });
    }
  }
  return t("did", { kind, action: what, title });
}

type Acted = Pick<HistoryItem, "kind" | "id" | "action" | "subtask">;

/** The item that the user acted on. The others changed along with it. */
function actedOn<T extends Acted>(items: T[]): T {
  const of = (kind: AuditedEntity) => items.filter((item) => item.kind === kind);
  const [project] = of("project");
  if (project) return project;
  const tag = of("tag").find((item) => item.action !== "create");
  if (tag) return tag;
  const tasks = of("task");
  // Of a completion that repeats, not the next occurrence.
  const completion = tasks.filter((item) => item.action === "complete");
  const acted = completion.length ? completion : tasks;
  // Reopening a subtask reopens its parent along the way, anything else goes down.
  const down = acted.some((item) => item.action === "reopen");
  return acted.find((item) => item.subtask === down) ?? acted[0] ?? items[0]!;
}

/** An undo is about what the change that it goes back to was about. */
function mainItem({ items, origin }: HistoryEntry): HistoryItem {
  if (origin?.length) {
    const { id } = actedOn(origin);
    const found = items.find((item) => item.id === id);
    if (found) return found;
  }
  return actedOn(items);
}

function fieldViews(say: Words, item: HistoryItem): FieldView[] {
  const { t, value, label, timeZone, occurrenceLines, completionLines } = say;
  // The own zone goes without saying, where there is nothing to compare it with.
  const whole = item.action === "create" || item.action === "delete";
  const fields = item.fields.filter(
    ({ field, before, after }) =>
      !(item.kind === "event" && whole && field === "timezone" && (after ?? before) === timeZone),
  );
  // The times are those of the user, which an event of another zone has to say.
  const elsewhere = item.timeZones?.some((zone) => zone !== timeZone);
  const name = (field: string) =>
    elsewhere && (field === "startsAt" || field === "endsAt")
      ? label(`${field}Yours`)
      : label(field);
  return inOrder(item.kind, fields).map(({ field, before, after }) => {
    // A session has other words for its status.
    const said = item.kind === "focus_session" && field === "status" ? "sessionStatus" : field;
    // Whether the event is completed, not when.
    const completion = item.kind === "event" && field === "completedAt";
    const state = (raw: unknown) => t(raw ? "value.completed" : "value.open");
    if (field === "completions") {
      return { label: name(field), after: completionLines(datesOf(before, after), after) };
    }
    // Said per date, as what happened, not as two states.
    if (field === "exceptions") {
      return { label: name(field), after: occurrenceLines(occurrencesOf(before, after)) };
    }
    const shown = (raw: unknown) => (completion ? state(raw) : value(said, raw));
    return {
      label: completion ? label("status") : name(field),
      ...(item.action !== "create" && { before: shown(before) }),
      ...(item.action !== "delete" && { after: shown(after) }),
    };
  });
}

function entryView(say: Words, entry: HistoryEntry): EntryView {
  const { t } = say;
  const main = mainItem(entry);
  const others = entry.totalItems - 1;
  const text = sentence(say, main, entry.items);
  const { undo } = entry;
  return {
    changeId: entry.changeId,
    text: others > 0 ? t("withOthers", { text, count: others }) : text,
    title: main.title ?? t("kindName", { kind: main.kind }),
    createdAt: entry.createdAt.toISOString(),
    ...say.day(entry.createdAt),
    actor: say.actor(entry),
    actorKind: entry.actor,
    items: entry.items.map((item) => ({
      id: item.id,
      text: sentence(say, item, entry.items),
      fields: fieldViews(say, item),
    })),
    moreItems: entry.totalItems - entry.items.length,
    undoOf: entry.undoOf && {
      changeId: entry.undoOf.changeId,
      label: t("undoOf", {
        time: say.time(entry.undoOf.createdAt),
        actor: say.actor(entry.undoOf),
      }),
    },
    undoneBy: entry.undoneBy,
    undo: undo.possible
      ? { state: "possible" }
      : undo.reason === "already_undone"
        ? { state: "done" }
        : undo.reason === "changed_since"
          ? { state: "changed" }
          : {
              state: "never",
              // Every start and pause would say it, where no one looks for an undo.
              reason:
                undo.reason === "session_not_undoable" ? "" : t(`refused.${undo.reason}`),
            },
  };
}

export async function readHistorySnapshot(
  session: Session,
  pages: number,
): Promise<HistorySnapshot> {
  const say = await words(session);
  // Before the read, so that a later stamp never has older data.
  const readAt = Date.now();
  const entries: HistoryEntry[] = [];
  let before: number | undefined;
  for (let page = 0; page < pages; page++) {
    const result = await listHistory(authorOf(session), { before, limit: pageSize });
    if (result.status !== "ok") throw new Error(`The history could not be read: ${result.status}`);
    entries.push(...result.value.entries);
    before = result.value.nextBefore ?? undefined;
    if (before === undefined) break;
  }
  return {
    readAt,
    pages,
    timeZone: say.timeZone,
    entries: entries.map((entry) => entryView(say, entry)),
    hasMore: before !== undefined && pages < maxPages,
    cutOff: before !== undefined && pages >= maxPages,
  };
}

/** The answer to an undo in the words of the user. */
export async function undoView(
  session: Session,
  result: UndoResult,
): Promise<Exclude<UndoView, { status: "ok" }>> {
  const say = await words(session);
  switch (result.status) {
    case "refused":
      return result.reason === "already_undone"
        ? { status: "already" }
        : { status: "refused", reason: say.t(`refused.${result.reason}`) };
    case "conflict":
      return {
        status: "conflict",
        items: result.conflicts.map(say.conflict),
        moreItems: result.total - result.conflicts.length,
      };
    case "not_found":
      return { status: "gone" };
    default:
      return { status: "rejected" };
  }
}
