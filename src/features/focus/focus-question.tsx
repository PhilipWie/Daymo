"use client";

// Asks before focus on a task takes the place of an active session. It shows the
// session as it is now, which may have ended or changed since it was asked.
import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef } from "react";

import { useHoldErrors } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DOUBLE_CLICK } from "@/components/ui/double-click";
import type { ListedSessionView } from "@/lib/focus";

import type { FocusTask } from "./task-focus";

type Props = {
  task: FocusTask;
  /** The ID of the session that was active when it was asked. */
  about: string;
  session: ListedSessionView | null;
  onClose: () => void;
  onStart: () => void;
  /** Finishes the session that is shown, and starts. */
  onReplace: (shown: ListedSessionView) => void;
};

export function FocusQuestion({ task, about, session, onClose, onStart, onReplace }: Props) {
  const t = useTranslations("Focus.task.question");
  const keep = useRef<HTMLButtonElement>(null);
  useHoldErrors(true);
  // A double tap, or a press meant for the session of a moment ago.
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = Date.now();
  }, [session?.id]);
  const read = () => Date.now() - since.current > DOUBLE_CLICK;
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
          <Button
            onClick={() => {
              if (!read()) return;
              if (session) onReplace(session);
              else onStart();
            }}
          >
            {t(session ? "replace" : "startNow")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
