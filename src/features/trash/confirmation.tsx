"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

import type { TrashEntryView, TrashSnapshot } from "./types";

/** What the user is asked to confirm, as it was when they asked for it. */
export type Asked =
  | { entry: TrashEntryView }
  /** Emptying the trash, as the list shows it at the time of the confirmation. */
  | { entry?: never };

export type Question = Asked & {
  key: number;
  pending: boolean;
  /** Why the last attempt did not work. */
  failure?: string;
  signedOut?: boolean;
  /** An attempt may have deleted something, although no answer says so. */
  unknown?: boolean;
};

type ConfirmationProps = {
  question: Question | undefined;
  /** What emptying would delete now. */
  total: TrashSnapshot["total"];
  /** A restore is not settled, so it is unclear what would be deleted. */
  blocked: boolean;
  onClose: () => void;
  onConfirm: (question: Question) => void;
};

export function Confirmation(props: ConfirmationProps) {
  const { question, total, blocked, onClose, onConfirm } = props;
  const t = useTranslations("Trash");
  const tasks = useTranslations("Tasks");
  const cancel = useRef<HTMLButtonElement>(null);
  const reason = useId();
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
                  count: question.entry.tasks + question.entry.alsoDeleted,
                })
              : t("confirm.empty", total)}
          </p>
          <p className="font-semibold">{t("confirm.final")}</p>
          {question.entry && <p className="text-sm text-muted">{t("confirm.rest")}</p>}
          {question.failure && !question.pending && (
            <p role="alert" className="flex gap-2 rounded-md border border-danger bg-surface p-3">
              <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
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
            <p id={reason} role="alert" className="rounded-md border border-control p-3">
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
              aria-disabled={blocked}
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
