"use client";

import { ChevronDown, ChevronUp, History } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-class";
import { cardClass } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Pill } from "@/components/ui/pill";
import { useTasks } from "@/features/tasks/tasks-provider";
import { useNow } from "@/lib/use-now";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { useReload } from "@/lib/changes/use-reload";
import { today } from "@/lib/due-date";

import { loadHistory } from "./api";
import { historyPath } from "@/components/changes/paths";
import type { ConflictView, EntryView, HistorySnapshot } from "./types";
import type { Attempt } from "@/components/changes/use-undo";

const anchor = (changeId: string) => `change-${changeId}`;
const linkClass = "inline-flex min-h-11 items-center underline";

export function HistoryList({ snapshot: rendered }: { snapshot: HistorySnapshot }) {
  const t = useTranslations("History");
  const tasks = useTasks();
  const { snapshot, receive, attempts, undo, showPages, dismiss } = useChanges().history;
  const { pages } = rendered;
  useEffect(() => receive(rendered), [receive, rendered]);

  // The loader is kept from the first time, so what it reads must be a ref.
  const wanted = useRef(pages);
  const load = useReload(async () => {
    const loaded = await loadHistory(wanted.current, SEND_TIMEOUT);
    if ("status" in loaded) return loaded.status === "signed_out";
    receive(loaded);
    return true;
  });
  // On arriving, as going back shows a page as it was rendered before, and after
  // a change of the tasks, which is a new entry.
  const tasksReadAt = tasks.store.meta?.readAt;
  useEffect(() => {
    wanted.current = pages;
    showPages(pages);
    void load();
  }, [load, showPages, pages, tasksReadAt]);

  const newest =
    snapshot && snapshot.pages === pages && snapshot.readAt > rendered.readAt ? snapshot : rendered;
  const { entries, hasMore } = newest;
  const listed = new Set(entries.map((entry) => entry.changeId));
  // Chosen here, so that a tab that stays open over midnight is right.
  const current = today(useNow(rendered.readAt), newest.timeZone);
  // Of the calendar date, so that a day of 23 or 25 hours makes no difference.
  const previous = new Date(Date.parse(current) - 86_400_000).toISOString().slice(0, 10);
  const dayName = ({ day, dayLabel }: EntryView) =>
    day === current ? t("today") : day === previous ? t("yesterday") : dayLabel;

  const container = useRef<HTMLDivElement>(null);
  // The entry whose button was used, until its answer is there.
  const acted = useRef<string>(null);
  // The number of entries before older ones were asked for.
  const shown = useRef<number>(null);

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const card = (id: string) => root.querySelector<HTMLElement>(`#${anchor(id)}`);
    if (shown.current !== null && entries.length > shown.current) {
      card(entries[shown.current]!.changeId)?.focus();
      shown.current = null;
    }
    const id = acted.current;
    if (!id || attempts[id]) return;
    // Undone: the button is gone, so the focus goes to its entry.
    if (card(id)?.querySelector("[data-undo]")) return;
    acted.current = null;
    // Not if the user has moved on meanwhile.
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused.tagName !== "MAIN") return;
    card(id)?.focus();
  });

  if (entries.length === 0) {
    return (
      <div className={cardClass}>
        <EmptyState icon={History} title={t("emptyTitle")} description={t("emptyDescription")} />
      </div>
    );
  }

  return (
    <div ref={container}>
      <ol aria-label={t("list")} className="flex flex-col gap-6">
        {byDay(entries).map(({ key, group }) => (
          <Day key={key} label={dayName(group[0]!)}>
            {group.map((entry) => (
              <Entry
                key={entry.changeId}
                entry={entry}
                listed={listed}
                attempt={attempts[entry.changeId]}
                onUndo={() => {
                  acted.current = entry.changeId;
                  undo(entry.changeId, entry.title, !!entry.undoOf);
                }}
                onDismiss={() => {
                  dismiss(entry.changeId);
                  container.current
                    ?.querySelector<HTMLElement>(`#${anchor(entry.changeId)}`)
                    ?.focus();
                }}
              />
            ))}
          </Day>
        ))}
      </ol>
      {hasMore && (
        <Link
          href={`${historyPath}?pages=${pages + 1}`}
          replace
          scroll={false}
          onClick={() => {
            shown.current = entries.length;
          }}
          className={`${buttonClass("secondary")} mt-4`}
        >
          {t("more")}
        </Link>
      )}
      {newest.cutOff && <p className="mt-4 text-muted">{t("cutOff")}</p>}
    </div>
  );
}

/**
 * The entries, which are the newest first, in runs of the same day. The key stays
 * when entries join a run, so that open details and the focus stay too.
 */
function byDay(entries: EntryView[]): { key: string; group: EntryView[] }[] {
  const runs: { key: string; group: EntryView[] }[] = [];
  // A day can come twice, after a change of the time zone or clock.
  const seen = new Map<string, number>();
  for (const entry of entries) {
    const last = runs.at(-1);
    if (last?.group[0]!.day === entry.day) {
      last.group.push(entry);
      continue;
    }
    const before = seen.get(entry.day) ?? 0;
    seen.set(entry.day, before + 1);
    runs.push({ key: `${entry.day} ${before}`, group: [entry] });
  }
  return runs;
}

function Day({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <li>
      <h2 id={id} className="mb-2.5 px-1 font-display text-xl font-semibold">
        {label}
      </h2>
      <ol aria-labelledby={id} className={cardClass}>
        {children}
      </ol>
    </li>
  );
}

type EntryProps = {
  entry: EntryView;
  /** The changes on the page, which a link can lead to. */
  listed: ReadonlySet<string>;
  attempt: Attempt | undefined;
  onUndo: () => void;
  onDismiss: () => void;
};

function Entry({ entry, listed, attempt, onUndo, onDismiss }: EntryProps) {
  const t = useTranslations("History");
  const loginText = useTranslations("Tasks");
  const titleId = useId();
  const panel = useId();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  const { undo, undoOf, undoneBy } = entry;
  const isDone = undo.state === "done" || !!undoneBy;
  // An undo of an undo does the first change again.
  const action = undoOf ? "redo" : "undo";
  const offered = !isDone && undo.state !== "never";
  const hasDetails = entry.items.length > 1 || entry.items.some((item) => item.fields.length > 0);

  return (
    <li
      id={anchor(entry.changeId)}
      tabIndex={-1}
      aria-labelledby={titleId}
      className="scroll-mt-4 rounded-control py-2 pr-2 pl-3.5 target:bg-accent-soft"
    >
      <div className="flex min-h-12 flex-wrap items-center gap-x-3.5 gap-y-1">
        <div className="min-w-0 flex-[1_1_12rem]">
          <h3 id={titleId} className="font-medium break-words">
            {entry.text}
          </h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <Pill tone={["mcp", "assistant"].includes(entry.actorKind) ? "accent" : "neutral"}>{entry.actor}</Pill>
            <time dateTime={entry.createdAt}>{entry.timeLabel}</time>
          </p>
          {undoOf && (
            <p className="text-sm text-muted">
              {listed.has(undoOf.changeId) ? (
                <a href={`#${anchor(undoOf.changeId)}`} className={linkClass}>
                  {undoOf.label}
                </a>
              ) : (
                undoOf.label
              )}
            </p>
          )}
          {isDone && (
            <p className="text-sm font-medium">
              {undoneBy && listed.has(undoneBy) ? (
                <a href={`#${anchor(undoneBy)}`} className={linkClass}>
                  {t("undone")}
                </a>
              ) : (
                t("undone")
              )}
            </p>
          )}
          {!isDone && undo.state === "never" && undo.reason && (
            <p className="text-sm text-muted">{undo.reason}</p>
          )}
          {undo.state === "changed" && !attempt && (
            <p className="text-sm text-muted">{t("changedSince")}</p>
          )}
        </div>
        {(hasDetails || offered) && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
            {hasDetails && (
              <Button
                variant="quiet"
                className="px-3! text-sm"
                aria-expanded={open}
                aria-controls={panel}
                aria-label={t("detailsLabel", { text: entry.text })}
                onClick={() => setOpen(!open)}
              >
                {t("details")}
                <Chevron aria-hidden="true" className="size-4 shrink-0" />
              </Button>
            )}
            {offered && (
              <Button
                data-undo
                variant="soft"
                aria-label={t(`${action}Label`, { text: entry.text })}
                pending={attempt?.state === "pending"}
                onClick={onUndo}
              >
                {t(action)}
              </Button>
            )}
          </div>
        )}
      </div>
      {hasDetails && (
        <div id={panel} hidden={!open}>
          <ul className="border-l-2 border-border pl-3">
            {entry.items.map((item) => (
              <li key={item.id} className="py-1">
                {entry.items.length > 1 && <p className="break-words">{item.text}</p>}
                <dl className="text-sm">
                  {item.fields.map((field) => (
                    <div key={field.label} className="py-1">
                      <dt className="font-medium">{field.label}</dt>
                      {field.before !== undefined && (
                        <dd className="break-words whitespace-pre-line text-muted">
                          {t("before", { value: field.before })}
                        </dd>
                      )}
                      {field.after !== undefined && (
                        <dd className="break-words whitespace-pre-line">
                          {t(field.before === undefined ? "value.only" : "after", {
                            value: field.after,
                          })}
                        </dd>
                      )}
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          {entry.moreItems > 0 && (
            <p className="text-sm text-muted">{t("moreItems", { count: entry.moreItems })}</p>
          )}
        </div>
      )}
      {!isDone && attempt?.state === "failed" && (
        <p role="alert" className="mt-1 font-medium">
          {attempt.text}{" "}
          {attempt.signedOut && (
            <a href="/login" target="_blank" rel="noopener" className={linkClass}>
              {loginText("loginAgain")}
            </a>
          )}
        </p>
      )}
      {!isDone && attempt?.state === "conflict" && (
        <Conflict {...attempt} redo={!!undoOf} onDismiss={onDismiss} />
      )}
    </li>
  );
}

type ConflictProps = {
  items: ConflictView[];
  moreItems: number;
  redo: boolean;
  onDismiss: () => void;
};

function Conflict({ items, moreItems, redo, onDismiss }: ConflictProps) {
  const t = useTranslations("History");
  const titleId = useId();
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className="mt-2 rounded-control border border-danger-ink p-3"
    >
      <p id={titleId} role="alert" className="font-medium">
        {t(redo ? "conflict.redoTitle" : "conflict.title")}
      </p>
      <ul>
        {items.map((item) => (
          <li key={item.id} className="mt-2">
            <p className="break-words">{t("conflict.item", { title: item.title })}</p>
            {item.note && <p className="text-sm">{item.note}</p>}
            <dl className="text-sm">
              {item.fields.map((field) => (
                <div key={field.label} className="py-1">
                  <dt className="font-medium">{field.label}</dt>
                  <dd className="break-words whitespace-pre-line">
                    {t("conflict.written", { value: field.written })}
                  </dd>
                  <dd className="break-words whitespace-pre-line">
                    {t("conflict.current", { value: field.current })}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {moreItems > 0 && <p className="text-sm">{t("moreItems", { count: moreItems })}</p>}
      <p className="mt-2 text-sm">{t("conflict.advice")}</p>
      <Button variant="secondary" className="mt-2" onClick={onDismiss}>
        {t("conflict.close")}
      </Button>
    </div>
  );
}
