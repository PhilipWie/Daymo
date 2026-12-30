"use client";

import { CircleAlert, Folder, ListTodo, RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { startTransition, useEffect, useId, useOptimistic, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-class";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Notification, type NotificationMessage } from "@/components/ui/notification";

import * as actions from "./actions";
import type { DeleteResult, RestoreResult, TrashEntryView } from "./types";

type Total = { projects: number; tasks: number };

/** What the user is asked to confirm, as it was when they asked for it. */
type Question = { key: number; pending: boolean; failure?: string } & (
  | { entry: TrashEntryView; total?: never; mark?: never }
  | { entry?: never; total: Total; mark: string }
);

/** Which element gets the focus once another one has left the page. */
type FocusMove = { gone: string; then: string };

type TrashListProps = {
  entries: TrashEntryView[];
  total: Total;
  /** Stands for the whole trash as shown. */
  mark: string;
  /** The address that shows older entries too. */
  more: string | null;
};

const card = (id: string) => `[data-entry="${id}"]`;
// The heading of the page, or what is left to do there.
const afterAll = "[data-back]";

export function TrashList({ entries: serverEntries, total, mark, more }: TrashListProps) {
  const t = useTranslations("Trash");
  const [entries, hide] = useOptimistic(serverEntries, (list, id: string) =>
    list.filter((entry) => entry.id !== id),
  );
  const [question, setQuestion] = useState<Question>();
  const [notice, setNotice] = useState<NotificationMessage & { tone: "info" | "error" }>();
  const container = useRef<HTMLDivElement>(null);
  const counter = useRef(0);
  const focusMove = useRef<FocusMove>(null);
  // The number of entries before older ones were asked for.
  const shown = useRef<number>(null);
  // The questions that are no longer on screen.
  const closed = useRef(new Set<number>());

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    if (shown.current !== null && serverEntries.length > shown.current) {
      const entry = serverEntries[shown.current]!;
      shown.current = null;
      root.querySelector<HTMLElement>(`${card(entry.id)} button`)?.focus();
    }
    const move = focusMove.current;
    if (!move || question || root.querySelector(move.gone)) return;
    focusMove.current = null;
    // The link back is outside of this list.
    const target = root.querySelector(move.then) ?? document.querySelector(afterAll);
    (target as HTMLElement | null)?.focus();
  });

  const notify = (text: string, tone: "info" | "error" = "error") =>
    setNotice({ id: ++counter.current, text, tone });

  /** Where the focus goes when the entry is gone. */
  function moveFocus(entry: TrashEntryView) {
    const index = entries.findIndex((other) => other.id === entry.id);
    const neighbour = entries[index + 1] ?? entries[index - 1];
    focusMove.current = {
      gone: card(entry.id),
      then: neighbour ? `${card(neighbour.id)} button` : afterAll,
    };
  }

  /** Loads the list again if the change may have been made without an answer. */
  const reloadLater = () =>
    setTimeout(() => startTransition(() => actions.reloadTrash().catch(() => {})), 2000);

  function where(entry: TrashEntryView, result: RestoreResult & { status: "restored" }) {
    const title = entry.title;
    if (entry.kind === "project") {
      return t("restored.project", { title, count: entry.tasks });
    }
    const { projectId, parentId } = result;
    if (parentId && parentId === entry.parentId) {
      return t("restored.subtask", { title, parent: entry.parentTitle ?? "" });
    }
    const home = !projectId ? "inbox" : projectId === entry.projectId ? "project" : "elsewhere";
    const reason =
      entry.parentId && !parentId
        ? "withoutParent"
        : entry.projectId && !projectId
          ? "withoutProject"
          : "back";
    return t(`restored.${reason}`, { title, home, name: entry.projectName ?? "" });
  }

  function restore(entry: TrashEntryView) {
    const { id, kind, title, version } = entry;
    moveFocus(entry);
    setNotice(undefined);
    startTransition(async () => {
      hide(id);
      const result = await actions
        .restoreEntry(kind, id, version)
        .catch(() => ({ status: "failed" as const }));
      if (result.status === "restored") return notify(where(entry, result), "info");
      if (result.status === "already") return notify(t("notice.already", { title }), "info");
      notify(t(`notice.${result.status}`, { title }));
      if (result.status === "failed") reloadLater();
    });
  }

  function ask(next: { entry: TrashEntryView } | { total: Total; mark: string }) {
    setNotice(undefined);
    setQuestion({ ...next, key: ++counter.current, pending: false });
  }

  function close() {
    if (question) closed.current.add(question.key);
    setQuestion(undefined);
  }

  function confirm(asked: Question) {
    const { entry } = asked;
    const title = entry?.title ?? "";
    if (asked.pending) return;
    setQuestion({ ...asked, pending: true, failure: undefined });
    startTransition(async () => {
      const result: DeleteResult | { status: "failed" } = await (
        entry
          ? actions.deleteForGood(entry.kind, entry.id, entry.mark)
          : actions.emptyTrash(asked.mark)
      ).catch(() => ({ status: "failed" as const }));
      const open = !closed.current.has(asked.key);

      if (result.status === "failed" || result.status === "signed_out") {
        const failure = t(`notice.${result.status === "failed" ? "deleteFailed" : "deleteSignedOut"}`);
        if (result.status === "failed") reloadLater();
        if (!open) return notify(failure);
        return setQuestion({ ...asked, pending: false, failure });
      }
      if (result.status === "deleted") {
        if (entry) moveFocus(entry);
        else focusMove.current = { gone: "[data-entry]", then: afterAll };
        notify(entry ? t("notice.deleted", { title }) : t("notice.emptied"), "info");
      } else {
        const key = {
          changed: "deleteChanged",
          restored: "deleteRestored",
          gone: "deleteGone",
          rejected: "deleteRejected",
        } as const;
        notify(t(`notice.${key[result.status]}`, { title }));
      }
      if (open) setQuestion(undefined);
    });
  }

  return (
    <div ref={container} className="mt-2">
      <p className="text-muted">{t("intro")}</p>

      {entries.length === 0 && !more ? (
        <EmptyState icon={Trash2} title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        <>
          <Button
            data-empty
            variant="secondary"
            className="mt-4 text-danger!"
            onClick={() => ask({ total, mark })}
          >
            <Trash2 aria-hidden="true" className="size-5" />
            {t("empty")}
          </Button>
          <ul aria-label={t("list")} className="mt-4">
            {entries.map((entry) => (
              <Entry
                key={entry.id}
                entry={entry}
                onRestore={restore}
                onDelete={(chosen) => ask({ entry: chosen })}
              />
            ))}
          </ul>
          {more && (
            <Link
              href={more}
              replace
              scroll={false}
              onClick={() => {
                shown.current = serverEntries.length;
              }}
              className={`${buttonClass("secondary")} mt-4`}
            >
              {t("more")}
            </Link>
          )}
        </>
      )}

      <Confirmation question={question} onClose={close} onConfirm={confirm} />
      <Notification
        message={notice ?? null}
        tone={notice?.tone}
        onDismiss={() => setNotice(undefined)}
      />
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
          <p className="text-sm break-words text-muted">
            <time dateTime={entry.deletedAt}>{t("deleted", { date: entry.deletedLabel })}</time>
            {from && <> · {from}</>}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-1 gap-y-2">
            <Button
              variant="secondary"
              aria-label={t("restoreLabel", { title })}
              onClick={() => onRestore(entry)}
            >
              <RotateCcw aria-hidden="true" className="size-4" />
              {t("restore")}
            </Button>
            <Button
              variant="quiet"
              className="px-2! text-danger!"
              aria-label={t("deleteLabel", { title })}
              onClick={() => onDelete(entry)}
            >
              {t("delete")}
            </Button>
          </div>
        </div>
      </div>
    </li>
  );
}

type ConfirmationProps = {
  question: Question | undefined;
  onClose: () => void;
  onConfirm: (question: Question) => void;
};

function Confirmation({ question, onClose, onConfirm }: ConfirmationProps) {
  const t = useTranslations("Trash");
  const cancel = useRef<HTMLButtonElement>(null);
  const entry = question?.entry;

  return (
    <Dialog
      key={question?.key}
      open={!!question}
      onClose={onClose}
      title={t(entry ? `confirm.${entry.kind}Title` : "confirm.emptyTitle")}
      initialFocus={cancel}
    >
      {question && (
        <div className="flex flex-col gap-3">
          <p className="break-words">
            {question.entry
              ? t(`confirm.${question.entry.kind}`, {
                  title: question.entry.title,
                  count: question.entry.tasks,
                })
              : t("confirm.empty", question.total)}
          </p>
          <p className="font-semibold">{t("confirm.final")}</p>
          {question.entry && <p className="text-sm text-muted">{t("confirm.rest")}</p>}
          {question.failure && (
            <p role="alert" className="flex gap-2 rounded-md border border-danger bg-surface p-3">
              <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
              <span className="min-w-0 break-words">{question.failure}</span>
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button ref={cancel} variant="secondary" onClick={onClose}>
              {t("confirm.cancel")}
            </Button>
            <Button variant="danger" pending={question.pending} onClick={() => onConfirm(question)}>
              {t("delete")}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
