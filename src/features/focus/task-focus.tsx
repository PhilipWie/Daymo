"use client";

// What other features use of the focus timer: the button that starts focus on a
// task, its total focus time and whether it is in focus. They need no more.
import { Play } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-class";
import type { ListedSessionView } from "@/lib/focus";

import { loadTotal } from "./api";

export type FocusTask = { id: string; title: string };
/** Closes a dialog on the way to the timer. False if it has to stay. */
export type Leave = () => boolean;

export type TaskFocus = {
  /** The active session as it is shown, and as the server has confirmed it. */
  session: ListedSessionView | null;
  confirmed: ListedSessionView | null;
  /** Counts what may have changed a total. */
  changes: number;
  focusOn: (task: FocusTask, leave?: Leave) => void;
  /** A button that finishes the session, if it is for this task or a subtask of it. */
  offerFinish: (completed: string) => { text: string; run: () => void } | undefined;
};

/** Null without a provider, and before the state of the timer is there. */
export const TaskFocusContext = createContext<TaskFocus | null>(null);

export const useTaskFocus = () => useContext(TaskFocusContext);

export const useInFocus = (taskId: string) => useTaskFocus()?.session?.taskId === taskId;

type ButtonProps = {
  /** An open task that the server has. */
  task: FocusTask;
  leave?: Leave;
  /** With its text, for a dialog. */
  labelled?: boolean;
};

/** Starts focus on a task. For the task in focus, it leads to the timer. */
export function FocusButton({ task, leave, labelled }: ButtonProps) {
  const t = useTranslations("Focus.task");
  const focus = useTaskFocus();
  const active = useInFocus(task.id);
  const box = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  // For a message that stays longer than this render, or than the dialog.
  const latest = useRef(leave);
  useEffect(() => {
    latest.current = leave;
    return () => {
      latest.current = undefined;
    };
  });

  // The button and the link take each other's place, and the focus stays there.
  useLayoutEffect(() => {
    if (!pressed.current) return;
    const at = document.activeElement;
    if (at && at !== document.body && at.tagName !== "MAIN" && at.tagName !== "DIALOG") return;
    box.current?.querySelector<HTMLElement>("[data-focus-task]")?.focus();
  }, [active]);

  if (!focus) return null;
  const icon = <Play aria-hidden="true" className="size-4 fill-current" />;
  const name = t(active ? "active" : "start", { title: task.title });
  const text = labelled && t(active ? "activeShort" : "startShort");

  return (
    <span ref={box} className="flex shrink-0">
      {active ? (
        <Link
          href="/focus"
          data-focus-task={task.id}
          aria-label={name}
          className={buttonClass(labelled ? "primary" : "iconActive")}
          onClick={(event) => {
            // Not by the second click of a double click that started it.
            if (event.detail > 1 || latest.current?.() === false) event.preventDefault();
          }}
        >
          {icon}
          {text}
        </Link>
      ) : (
        <Button
          variant={labelled ? "secondary" : "icon"}
          data-focus-task={task.id}
          aria-label={name}
          onClick={() => {
            pressed.current = true;
            focus.focusOn(
              { id: task.id, title: task.title },
              leave && (() => latest.current?.() ?? true),
            );
          }}
        >
          {icon}
          {text}
        </Button>
      )}
    </span>
  );
}

/** The finished focus time of a task, with that of its subtasks. Nothing for none. */
export function FocusTotal({ taskId }: { taskId: string }) {
  const t = useTranslations("Focus.task");
  const focus = useTaskFocus();
  const known = !!focus;
  const running = [focus?.session, focus?.confirmed].some(
    (session) => session?.taskId === taskId || session?.taskParentId === taskId,
  );
  // What a number was read for. After a change, the old one is not shown.
  const key = `${taskId} ${focus?.changes} ${focus?.confirmed?.id}`;
  const [read, setRead] = useState<{ key: string; seconds: number }>();

  useEffect(() => {
    if (!known || running) return;
    let gone = false;
    void loadTotal(taskId).then((reply) => {
      if (!gone && !("status" in reply)) setRead({ key, seconds: reply.total });
    });
    return () => {
      gone = true;
    };
  }, [known, running, key, taskId]);

  if (running) return <p className="text-sm text-muted">{t("totalRunning")}</p>;
  if (read?.key !== key || !read.seconds) return null;
  const all = Math.floor(read.seconds / 60);
  const values = { hours: Math.floor(all / 60), minutes: all % 60 };
  const time = !all
    ? t("underMinute")
    : !values.hours
      ? t("minutes", values)
      : values.minutes
        ? t("hoursMinutes", values)
        : t("hours", values);
  return <p className="text-sm">{t("total", { time })}</p>;
}
