"use client";

// Asks before focus on a task takes the place of an active session. It shows the
// session as it is now, which may have ended or changed since it was asked.
import { useTranslations } from "next-intl";
import { useRef } from "react";

import { useHoldErrors } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import type { ListedSessionView } from "@/lib/focus";

import type { FocusTask } from "./task-focus";

type Props = {
  task: FocusTask;
  /** The ID of the session that was active when it was asked. */
  about: string;
  session: ListedSessionView | null;
  onClose: () => void;
  onStart: () => void;
  onReplace: () => void;
};

export function FocusQuestion({ task, about, session, onClose, onStart, onReplace }: Props) {
  const t = useTranslations("Focus.task.question");
  const keep = useRef<HTMLButtonElement>(null);
  useHoldErrors(true);
  useBackCloses(true, onClose);
  const already = session?.taskId === task.id;
  const news = !session
    ? t("ended")
    : already
      ? t("already", { title: task.title })
      : session.id !== about
        ? t("changed")
        : "";

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("title")}
      initialFocus={keep}
      // The button that opened it may have become the link to the timer.
      returnFocus={(opener) => [
        opener?.isConnected ? opener : null,
        ...document.querySelectorAll(`[data-focus-task="${task.id}"]`),
      ]}
    >
      <p role="status" className="font-medium break-words">
        {news}
      </p>
      {session && !already && (
        <p className="break-words">
          {session.kind !== "focus"
            ? t("break")
            : session.title
              ? t("focus", { current: session.title })
              : t("noTask")}{" "}
          {t("ask", { title: task.title })}
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button ref={keep} variant="secondary" onClick={onClose}>
          {t(already ? "done" : session ? "keep" : "dismiss")}
        </Button>
        {!already && (
          <Button onClick={session ? onReplace : onStart}>
            {t(session ? "replace" : "startNow")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
