"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

import type { TrashEntryView, TrashRoot } from "./types";

/** How the trash differs from what the dialog showed. */
export type Change = {
  /** What would be covered now. */
  now: TrashRoot[];
  /** Titles of entries whose restore did not work, which would be deleted too. */
  back: string[];
};

/** What the user is asked to confirm. */
export type Asked =
  | { entry: TrashEntryView }
  /** Emptying the trash, as the list shows it at the time of the confirmation. */
  | { entry?: never };

/** The numbers of projects, tasks and events that deleting these entries removes. */
function count(roots: TrashRoot[]) {
  let projects = 0;
  let tasks = 0;
  let events = 0;
  for (const root of roots) {
    if (root.kind === "project") projects++;
    else if (root.kind === "event") events++;
    else tasks++;
    tasks += root.tasks + root.alsoDeleted;
  }
  return { projects, tasks, events };
}

export type Question = Asked & {
  key: number;
  /**
   * What the dialog has shown and a click may delete. It only changes when the
   * user says so.
   */
  covers: TrashRoot[];
  /** Entries that were being restored when it was asked, which it left out. */
  restoring: { id: string; title: string }[];
  /** The change that the user has accepted last. */
  accepted?: Change;
  pending: boolean;
  /** Why the last attempt did not work. */
  failure?: string;
  signedOut?: boolean;
  /** An attempt may have deleted something, although no answer says so. */
  unknown?: boolean;
};

type ConfirmationProps = {
  question: Question | undefined;
  /** Set while the trash differs from what the question covers. */
  change: Change | undefined;
  onAccept: (change: Change) => void;
  /** A restore is not settled, so it is unclear what would be deleted. */
  blocked: boolean;
  onClose: () => void;
  onConfirm: (question: Question) => void;
};

export function Confirmation(props: ConfirmationProps) {
  const { question, change, blocked, onAccept, onClose, onConfirm } = props;
  const t = useTranslations("Trash");
  const tasks = useTranslations("Tasks");
  const cancel = useRef<HTMLButtonElement>(null);
  const reason = useId();
  const entry = question?.entry;
  // It stays after it is accepted, so that nothing moves under the pointer.
  const shownChange = change ?? question?.accepted;
  // It then says what would be deleted.
  const showsChange = !!shownChange && !blocked && !question?.pending;

  /** What deleting these entries means, in words. */
  function describe(roots: TrashRoot[]) {
    if (!entry) return t("confirm.empty", count(roots));
    const [root] = roots;
    const values = { title: entry.title, count: root ? root.tasks + root.alsoDeleted : 0 };
    return t(`confirm.${entry.kind}`, values);
  }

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
          {/* At the top, so that it cannot appear under a pointer that is about to delete. */}
          {showsChange && shownChange && (
            <div className="flex flex-col items-start gap-2 rounded-control border border-danger-ink p-3">
              <div role="alert" className="flex flex-col gap-1 break-words">
                <p className="font-semibold">
                  {entry
                    ? t("confirm.entryChanged", { title: entry.title })
                    : t("confirm.trashChanged")}
                </p>
                <p>{describe(shownChange.now)}</p>
                {shownChange.back.map((title) => (
                  <p key={title}>{t("confirm.notRestored", { title })}</p>
                ))}
              </div>
              <Button
                variant="secondary"
                aria-disabled={!change}
                onClick={() => onAccept(shownChange)}
              >
                {t("confirm.accept")}
              </Button>
            </div>
          )}
          {!showsChange && <p className="break-words">{describe(question.covers)}</p>}
          <p className="font-semibold">{t("confirm.final")}</p>
          {question.entry && <p className="text-sm text-muted">{t("confirm.rest")}</p>}
          {question.failure && !question.pending && (
            <p role="alert" className="flex gap-2 rounded-control border border-danger-ink bg-surface p-3">
              <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger-ink" />
              <span className="min-w-0 break-words">
                {question.failure}
                {question.signedOut && (
                  <a
                    href="/login"
                    target="_blank"
                    rel="noopener"
                    className="flex min-h-11 items-center font-semibold underline"
                  >
                    {tasks("loginAgain")}
                  </a>
                )}
              </span>
            </p>
          )}
          {blocked && !question.pending && (
            <p id={reason} role="alert" className="rounded-control border border-input p-3">
              {t("confirm.waiting")}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button ref={cancel} variant="secondary" onClick={onClose}>
              {t("confirm.cancel")}
            </Button>
            <Button
              variant="danger"
              pending={question.pending}
              aria-disabled={blocked || !!change}
              aria-describedby={blocked ? reason : undefined}
              onClick={() => onConfirm(question)}
            >
              {t("delete")}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
