"use client";

import { Folder, ListTodo, RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-class";
import { EmptyState } from "@/components/ui/empty-state";
import { useTasks } from "@/features/tasks/tasks-provider";

import { useTrash } from "./trash-provider";
import type { TrashEntryView, TrashSnapshot } from "./types";

/** Which element gets the focus once another one has left the page. */
type FocusMove = { gone: string; then: string };

const card = (id: string) => `[data-entry="${id}"]`;
// The heading of the page, which is outside of this list.
const afterAll = "[data-after-entries]";

export function TrashList({ snapshot: rendered }: { snapshot: TrashSnapshot }) {
  const t = useTranslations("Trash");
  const { snapshot, restoring, receive, refresh, restore, ask } = useTrash();
  // Confirmations are about what this list shows.
  useEffect(() => receive(rendered), [receive, rendered]);
  // A change of the tasks, such as moving one to the trash, changes this list.
  const tasksReadAt = useTasks().store.meta?.readAt;
  const { pages } = rendered;
  // Also on arriving: going back shows a page as it was rendered before.
  useEffect(() => refresh(pages), [refresh, pages, tasksReadAt]);

  const newest =
    snapshot && snapshot.pages === pages && snapshot.readAt > rendered.readAt ? snapshot : rendered;
  const entries = newest.entries.filter((entry) => !restoring.has(entry.id));
  const more = newest.hasMore ? `/trash?pages=${pages + 1}` : null;

  const container = useRef<HTMLDivElement>(null);
  const focusMove = useRef<FocusMove>(null);
  // The number of entries before older ones were asked for.
  const shown = useRef<number>(null);

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    if (shown.current !== null && newest.entries.length > shown.current) {
      const entry = newest.entries[shown.current]!;
      shown.current = null;
      root.querySelector<HTMLElement>(`${card(entry.id)} button`)?.focus();
    }
    const move = focusMove.current;
    if (!move || root.querySelector(move.gone) || document.querySelector("dialog[open]")) return;
    focusMove.current = null;
    // Not if the user has moved on meanwhile.
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused.tagName !== "MAIN") return;
    const target = root.querySelector(move.then) ?? document.querySelector(afterAll);
    (target as HTMLElement | null)?.focus();
  });

  /** Where the focus goes when the entry is gone. */
  function moveFocus(entry: TrashEntryView) {
    const index = entries.findIndex((other) => other.id === entry.id);
    const neighbour = entries[index + 1] ?? entries[index - 1];
    focusMove.current = {
      gone: card(entry.id),
      then: neighbour ? `${card(neighbour.id)} button` : afterAll,
    };
  }

  return (
    <div ref={container} className="mt-2">
      <p className="text-muted">{t("intro")}</p>

      {entries.length === 0 && !more ? (
        <EmptyState icon={Trash2} title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        <>
          <Button
            variant="secondary"
            className="mt-4 text-danger-ink!"
            onClick={() => {
              focusMove.current = { gone: "[data-entry]", then: afterAll };
              ask({});
            }}
          >
            <Trash2 aria-hidden="true" className="size-5" />
            {t("empty")}
          </Button>
          <ul aria-label={t("list")} className="mt-4">
            {entries.map((entry) => (
              <Entry
                key={entry.id}
                entry={entry}
                onRestore={(chosen) => {
                  moveFocus(chosen);
                  restore(chosen);
                }}
                onDelete={(chosen) => {
                  moveFocus(chosen);
                  ask({ entry: chosen });
                }}
              />
            ))}
          </ul>
          {more && (
            <Link
              href={more}
              replace
              scroll={false}
              onClick={() => {
                shown.current = newest.entries.length;
              }}
              className={`${buttonClass("secondary")} mt-4`}
            >
              {t("more")}
            </Link>
          )}
        </>
      )}
    </div>
  );
}

type EntryProps = {
  entry: TrashEntryView;
  onRestore: (entry: TrashEntryView) => void;
  onDelete: (entry: TrashEntryView) => void;
};

function Entry({ entry, onRestore, onDelete }: EntryProps) {
  const t = useTranslations("Trash");
  const titleId = useId();
  const warningId = useId();
  // Asking before a restore that may leave two open copies of a repeating task.
  const [asking, setAsking] = useState(false);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) keepButton.current?.focus();
    // The answer goes away, and had the focus.
    else if (asked.current) restoreButton.current?.focus();
    asked.current = asking;
  }, [asking]);
  const { kind, title, parentTitle, projectName } = entry;
  const Icon = kind === "project" ? Folder : ListTodo;
  const from =
    kind === "project"
      ? null
      : parentTitle !== null
        ? t("from.parent", { title: parentTitle })
        : projectName !== null
          ? t("from.project", { name: projectName })
          : t("from.inbox");

  return (
    <li data-entry={entry.id} aria-labelledby={titleId} className="border-b border-border py-3">
      <div className="flex gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="font-medium break-words">
            {title}
          </h2>
          <p className="text-sm break-words text-muted">
            {t(`kind.${kind}`)}
            {entry.tasks > 0 && <> · {t("along", { count: entry.tasks })}</>}
          </p>
          {entry.withdrawn && <p className="text-sm text-muted">{t("withdrawn")}</p>}
          {entry.alsoDeleted > 0 && (
            <p className="text-sm text-muted">{t("alsoDeleted", { count: entry.alsoDeleted })}</p>
          )}
          <p className="text-sm break-words text-muted">
            <time dateTime={entry.deletedAt}>{t("deleted", { date: entry.deletedLabel })}</time>
            {from && <> · {from}</>}
          </p>
          {asking ? (
            <div role="group" aria-labelledby={warningId} className="mt-2 flex flex-col gap-2">
              <p id={warningId} role="alert" className="font-medium">
                {t("twoCopies")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button ref={keepButton} variant="secondary" onClick={() => setAsking(false)}>
                  {t("keepInTrash")}
                </Button>
                <Button onClick={() => onRestore(entry)}>{t("restoreAnyway")}</Button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-x-1 gap-y-2">
              <Button
                ref={restoreButton}
                variant="secondary"
                aria-label={t("restoreLabel", { title })}
                onClick={() => (entry.withdrawn ? setAsking(true) : onRestore(entry))}
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                {t("restore")}
              </Button>
              <Button
                variant="quiet"
                className="px-2! text-danger-ink!"
                aria-label={t("deleteLabel", { title })}
                onClick={() => onDelete(entry)}
              >
                {t("delete")}
              </Button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
