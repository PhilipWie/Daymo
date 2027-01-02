"use client";

// The cards of an answer, made from what the tools returned. They show the
// present state, as far as the chat, the lists or the calendar know it.
import { Timer } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { useChanges } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { ColorDot } from "@/components/ui/color-dot";
import { useCalendarContext } from "@/features/calendar/calendar-provider";
import { useFocus } from "@/features/focus/focus-provider";
import { CheckButton } from "@/features/tasks/check-button";
import { findTask, view } from "@/features/tasks/state";
import { useTasks } from "@/features/tasks/tasks-provider";
import type { TaskView } from "@/features/tasks/types";
import type { AssistantCard, CardEntry } from "@/lib/assistant";
import { formatPlainDate, type PlainDate } from "@/lib/format";
import { addDays } from "@/lib/recurrence/dates";

import { useAssistant, type Known } from "./assistant-provider";
import { entryKey } from "./chat-state";

const boxClass = "rounded-panel bg-control-soft";
const openClass =
  "flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-control px-2 text-left hover:bg-surface-hover";

/** The newest that is known of the entry of a card, and what is done with it. */
function useEntry(card: CardEntry) {
  const { known } = useAssistant();
  const { store, pending, meta, toggle, openById } = useTasks();
  const calendar = useCalendarContext().store;
  const key = entryKey(card);
  const said = known[key];
  /** A date of a series that is a task of its own by now. */
  const moved = !!said && said.id !== card.id;
  const id = said?.id ?? card.id;
  /** Of one date of a series. */
  const date = moved || key === card.id ? undefined : key.slice(card.id.length + 1);

  let entry: Known = said && (moved || said.version >= card.version) ? said : card;
  if (moved && known[id] && known[id].version >= entry.version) entry = known[id];
  // What is in the trash is not found in older lists, and a date of it in none.
  const final = said?.gone && date;
  const newer = (version: number) =>
    !final && (entry.gone ? version > entry.version : version >= entry.version);

  const changes = pending.map(({ change }) => change);
  const projects = meta?.projects ?? [];
  const task = findTask(view(store, null, changes).lists, id)?.task;
  if (task && newer(task.version)) {
    const ended = task.status === "completed";
    entry = {
      ...entry,
      title: task.title,
      priority: task.priority,
      version: task.version,
      ...((!date || task.dueDate === date) && {
        date: task.dueDate,
        time: task.dueTime,
        estimateMinutes: task.estimateMinutes ?? null,
      }),
      // Of a series in a list, only its end says something about a date.
      ...((!date || ended) && { completed: ended }),
      project: projects.find((project) => project.id === task.projectId) ?? null,
      gone: false,
    };
  }
  for (const days of Object.values(calendar)) {
    const found = days.tasks.find(
      (other) => other.id === id && (!date || other.occurrenceDate === date),
    );
    if (!found || !newer(found.version)) continue;
    entry = {
      ...entry,
      title: found.title,
      version: found.version,
      date: found.date,
      time: found.dueTime?.slice(0, 5) ?? null,
      estimateMinutes: found.estimateMinutes,
      completed: found.state === "done",
      gone: false,
    };
  }
  // Not answered yet.
  for (const change of changes) {
    if (change.type !== "complete" && change.type !== "reopen") continue;
    if (change.id === id && change.occurrenceDate === date) {
      entry = { ...entry, completed: change.type === "complete" };
    }
  }

  const asTask: TaskView = {
    id,
    title: entry.title,
    notes: "",
    priority: entry.priority,
    status: entry.completed ? "completed" : "open",
    dueDate: entry.date,
    dueTime: entry.time,
    recurrenceRule: null,
    recurrenceStart: null,
    projectId: entry.project?.id ?? null,
    parentId: null,
    tags: [],
    subtasks: [],
    position: 0,
    createdAt: "",
    version: entry.version,
    ...(date && { occurrenceDate: date }),
  };

  return {
    entry,
    task: asTask,
    color: projects.find((project) => project.id === entry.project?.id)?.color,
    toggle: () => toggle(asTask),
    open: () => void openById(id, entry.title, date ? { date, done: entry.completed } : undefined),
  };
}

/** When it starts, and if it has a length, when it ends. */
function useTimeRange() {
  const t = useTranslations("Assistant");
  return ({ time, estimateMinutes }: CardEntry) => {
    if (!time || !estimateMinutes) return time;
    const [hour, minute] = time.split(":").map(Number);
    const end = (hour! * 60 + minute! + estimateMinutes) % 1440;
    const two = (value: number) => String(value).padStart(2, "0");
    return t("card.range", { from: time, to: `${two(Math.floor(end / 60))}:${two(end % 60)}` });
  };
}

/** "Today", "Tomorrow", "Yesterday" or the short date. */
function useDayName(day: PlainDate) {
  const t = useTranslations("Assistant");
  const locale = useLocale();
  return (date: PlainDate) => {
    if (date === day) return t("day.today");
    if (date === addDays(day, 1)) return t("day.tomorrow");
    if (date === addDays(day, -1)) return t("day.yesterday");
    const year = date.slice(0, 4) === day.slice(0, 4) ? undefined : "numeric";
    return formatPlainDate(date, { locale, options: { day: "numeric", month: "short", year } });
  };
}

function EntryRow({ card, day }: { card: CardEntry; day: PlainDate }) {
  const t = useTranslations("Assistant");
  const dayName = useDayName(day);
  const { entry, task, color, toggle, open } = useEntry(card);
  const date = entry.date && entry.date !== day ? dayName(entry.date) : null;
  const when = [date, entry.time].filter(Boolean).join(", ");

  if (entry.gone) {
    return (
      <li className="flex min-h-12 items-center px-3 text-muted">
        <span className="min-w-0 truncate line-through">{entry.title}</span>
        <span className="sr-only">, {t("card.trashed")}</span>
      </li>
    );
  }
  return (
    <li className="flex min-h-12 items-center gap-1">
      <CheckButton task={task} color={color} project={entry.project?.name} onToggle={toggle} />
      <button type="button" onClick={open} className={openClass}>
        <span
          className={`min-w-0 flex-1 truncate font-medium ${entry.completed ? "text-muted line-through" : ""}`}
        >
          {entry.title}
        </span>
        {when && (
          <>
            {" "}
            <span className="shrink-0 text-sm text-muted tabular-nums">{when}</span>
          </>
        )}
      </button>
    </li>
  );
}

/**
 * Takes back what one call changed, the last change first, and stops at the
 * first one that cannot be.
 */
function Undo({ changeIds, title }: { changeIds: string[]; title: string }) {
  const t = useTranslations("Assistant");
  const history = useTranslations("History");
  const { attempts, undone, redone, undo } = useChanges().history;
  const left = changeIds.filter((id) => !undone.has(id));
  const pending = changeIds.some((id) => attempts[id]?.state === "pending");
  const done = left.length === 0;
  // Taken back again, which only the history can change once more.
  const restored = !done && changeIds.some((id) => redone.has(id));

  async function run() {
    for (const id of left.toReversed()) {
      const back = await new Promise<boolean>((resolve) => undo(id, title, false, resolve));
      if (!back) return;
    }
  }

  if (restored) return null;
  return (
    <>
      <Button
        variant="quiet"
        pending={pending}
        aria-disabled={done}
        aria-label={done ? undefined : t("card.undoOf", { title })}
        onClick={() => void run()}
        className="shrink-0"
      >
        {history(done ? "undone" : "undo")}
      </Button>
      {!done && !pending && left.length < changeIds.length && (
        <p role="status" className="w-full px-2 text-sm text-danger-ink">
          {t("card.partlyUndone", {
            done: changeIds.length - left.length,
            total: changeIds.length,
          })}
        </p>
      )}
    </>
  );
}

/** Whether all that a call changed is taken back. */
function useUndone(changeIds: string[]) {
  const { undone } = useChanges().history;
  return changeIds.every((id) => undone.has(id));
}

type ChangeCard = Extract<AssistantCard, { type: "change" }>;

const changeClass = `${boxClass} flex flex-wrap items-center justify-end gap-x-2 p-2`;

function ChangedEntry({ card, day }: { card: ChangeCard & { entry: CardEntry }; day: PlainDate }) {
  const t = useTranslations("Assistant");
  const dayName = useDayName(day);
  const timeRange = useTimeRange();
  const { entry, color, open } = useEntry(card.entry);
  const undone = useUndone(card.changeIds);
  const when = [entry.date && dayName(entry.date), timeRange(entry)].filter(Boolean).join(", ");
  // It is gone, so there is nothing to open.
  const gone = entry.gone || card.change === "trashed" || (card.change === "created" && undone);
  const text = (
    <>
      <ColorDot color={color ?? ""} className="size-2.5" />
      <span className="min-w-0 flex-1 break-words">
        <span className="block font-semibold">{entry.title}</span>{" "}
        <span className="block text-sm text-muted">
          {[t(`card.${card.change}`), when].filter(Boolean).join(" · ")}
        </span>
      </span>
    </>
  );

  return (
    <div className={changeClass}>
      {gone ? (
        <div className="flex min-h-11 min-w-0 flex-[1_1_10rem] items-center gap-3 px-2">{text}</div>
      ) : (
        <button type="button" onClick={open} className={`${openClass} flex-[1_1_10rem]`}>
          {text}
        </button>
      )}
      <Undo changeIds={card.changeIds} title={entry.title} />
    </div>
  );
}

/** Without an entry: a project, a date in the trash, or a call that failed. */
function Change({ card, day }: { card: ChangeCard; day: PlainDate }) {
  const t = useTranslations("Assistant");
  const dayName = useDayName(day);
  const { items } = useAssistant();
  if (card.entry) return <ChangedEntry card={{ ...card, entry: card.entry }} day={day} />;
  const { target } = card;
  // Of a date that went into the trash, a card above may have the name.
  const named = items
    .flatMap((item) => (item.role === "assistant" ? item.parts : []))
    .flatMap((part) => (part.type === "card" && part.card.type === "entries" ? part.card.entries : []))
    .findLast((entry) => entry.id === target?.id)?.title;
  const title = card.project?.name ?? named;
  const what = card.timer ? t("card.timer") : t(`card.${card.change}`);
  const about = [
    card.project && t("card.project"),
    what,
    target?.date && dayName(target.date),
  ];
  return (
    <div className={changeClass}>
      <p className="flex min-h-11 min-w-0 flex-[1_1_10rem] flex-col justify-center px-2 break-words">
        {title && <span className="font-semibold">{title}</span>}{" "}
        <span className="text-sm text-muted">{about.filter(Boolean).join(" · ")}</span>
      </p>
      {!card.timer && <Undo changeIds={card.changeIds} title={title ?? t("card.entry")} />}
    </div>
  );
}

/**
 * What was started or stopped. The history cannot take that back, but a session
 * that is still running can be paused.
 */
function Focus({ card }: { card: Extract<AssistantCard, { type: "focus" }> }) {
  const t = useTranslations("Assistant");
  const focus = useTranslations("Focus");
  const { snapshot, act } = useFocus();
  const { id, kind, taskTitle, plannedSeconds } = card.session;
  const title = kind === "focus" ? (taskTitle ?? focus("noTask")) : focus(`heading.${kind}`);
  // The session as it is now, if it is still the active one.
  const now = snapshot?.state.session?.id === id ? snapshot.state.session : undefined;
  const state = now
    ? t(now.status === "paused" ? "card.focusPaused" : "card.focusRunning")
    : t(card.change === "started" ? "card.focusStarted" : "card.focusStopped");

  return (
    <div className={changeClass}>
      <Link href="/focus" className={`${openClass} flex-[1_1_10rem]`}>
        <Timer aria-hidden="true" className="size-5 shrink-0 text-accent-ink" />
        <span className="min-w-0 flex-1 break-words">
          <span className="block font-semibold">{title}</span>{" "}
          <span className="block text-sm text-muted">
            {state} · {t("card.minutes", { minutes: Math.round(plannedSeconds / 60) })}
          </span>
        </span>
      </Link>
      {now && (
        // One button, so that the focus stays on it.
        <Button
          variant="quiet"
          onClick={() =>
            void act(
              {
                type: now.status === "paused" ? "resume" : "pause",
                id,
                version: now.version,
              },
              title,
            )
          }
          className="shrink-0"
        >
          {t(now.status === "paused" ? "card.resume" : "card.pause")}
        </Button>
      )}
    </div>
  );
}

export function Card({ card, day }: { card: AssistantCard; day: PlainDate }) {
  const t = useTranslations("Assistant");
  if (card.type === "change") return <Change card={card} day={day} />;
  if (card.type === "focus") return <Focus card={card} />;
  if (card.type !== "entries" || card.entries.length === 0) return null;
  const more = card.total - card.entries.length;
  return (
    <div className={`${boxClass} p-2`}>
      <ul>
        {card.entries.map((entry) => (
          <EntryRow key={entryKey(entry)} card={entry} day={day} />
        ))}
      </ul>
      {more > 0 && <p className="px-3 pt-1 text-sm text-muted">{t("card.more", { count: more })}</p>}
    </div>
  );
}
