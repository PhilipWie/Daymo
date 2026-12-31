// The history as the browser gets it, in the words of the user, only on the server.
import { getLocale, getTranslations } from "next-intl/server";

import { formatDateTime, formatNumber, formatPlainDate, formatPlainTime } from "@/lib/format";
import type { Locale } from "@/lib/locale";
import { colorName } from "@/lib/project-colors";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import type { AuditedEntity } from "@/lib/task-values";
import type { Session } from "@/server/services/auth";
import { listHistory, type HistoryEntry, type HistoryItem } from "@/server/services/history";
import type { Ref } from "@/server/services/history-values";
import type { UndoResult } from "@/server/services/undo";
import { getUserTimeZone } from "@/server/services/user-settings";

import {
  maxPages,
  pageSize,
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
  const actor = ({ actor, tokenName }: Pick<HistoryEntry, "actor" | "tokenName">) =>
    actor === "mcp" && tokenName
      ? t("actor.agentNamed", { name: tokenName })
      : t(`actor.${actor}`);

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
        return formatPlainDate(String(raw), { locale });
      case "dueTime":
        return formatPlainTime(String(raw), { locale });
      case "recurrenceRule": {
        const rule = describeRule(String(raw), null);
        return rule ? recurrenceText(rule, recurrence, locale) : t("value.ownRule");
      }
      case "color":
        return project(`color.${colorName(String(raw))}`);
      case "estimateMinutes":
        return t("value.minutes", { count: Number(raw) });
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
    "projectId",
    "parentId",
    "tagIds",
    "estimateMinutes",
    "recurrenceRule",
    "recurrenceStart",
    "color",
  ]);
  const label = (field: string) => t(`field.${fields.has(field) ? field : "other"}` as "field.other");

  return { t, locale, time, actor, value, label };
}

type Words = Awaited<ReturnType<typeof words>>;

/** Only its place in a list changed. */
const onlyReordered = (item: HistoryItem) =>
  item.reordered && item.fields.every(({ field }) => field !== "projectId" && field !== "parentId");

/**
 * What happened to one item, with its title. `items` are those of its change,
 * which tell whether a repeating task made or took back its next occurrence.
 */
function sentence({ t }: Words, item: HistoryItem, items: HistoryItem[]): string {
  const { kind, title, action } = item;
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
  return t("did", { kind, action: what, title });
}

/** The item that the user acted on. The others changed along with it. */
function mainItem(items: HistoryItem[]): HistoryItem {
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

function fieldViews({ value, label }: Words, item: HistoryItem): FieldView[] {
  return item.fields.map(({ field, before, after }) => ({
    label: label(field),
    ...(item.action !== "create" && { before: value(field, before) }),
    ...(item.action !== "delete" && { after: value(field, after) }),
  }));
}

function entryView(say: Words, entry: HistoryEntry): EntryView {
  const { t } = say;
  const main = mainItem(entry.items);
  const others = entry.totalItems - 1;
  const text = sentence(say, main, entry.items);
  const { undo } = entry;
  return {
    changeId: entry.changeId,
    text: others > 0 ? t("withOthers", { text, count: others }) : text,
    title: main.title ?? t("kindName", { kind: main.kind }),
    createdAt: entry.createdAt.toISOString(),
    timeLabel: say.time(entry.createdAt),
    actor: say.actor(entry),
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
        actor: say.actor({ actor: entry.undoOf.actor, tokenName: null }),
      }),
    },
    undoneBy: entry.undoneBy,
    undo: undo.possible
      ? { state: "possible" }
      : undo.reason === "already_undone"
        ? { state: "done" }
        : undo.reason === "changed_since"
          ? { state: "changed" }
          : { state: "never", reason: t(`refused.${undo.reason}`) },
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
    const result = await listHistory("ui", { before, limit: pageSize });
    if (result.status !== "ok") throw new Error(`The history could not be read: ${result.status}`);
    entries.push(...result.value.entries);
    before = result.value.nextBefore ?? undefined;
    if (before === undefined) break;
  }
  return {
    readAt,
    pages,
    entries: entries.map((entry) => entryView(say, entry)),
    hasMore: before !== undefined && pages < maxPages,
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
        items: result.conflicts.map((conflict) => ({
          id: conflict.id,
          title: conflict.title,
          fields: conflict.fields.map(({ field, written, current }) => ({
            label: say.label(field),
            written: say.value(field, written),
            current: say.value(field, current),
          })),
        })),
        moreItems: result.total - result.conflicts.length,
      };
    case "not_found":
      return { status: "gone" };
    default:
      return { status: "rejected" };
  }
}
