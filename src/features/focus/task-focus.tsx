"use client";

// What other features use of the focus timer: the button that starts focus on a
// task, its total focus time and whether it is in focus. They need no more.
import { Play } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-class";
import { stayOnPage } from "@/lib/changes/use-back-closes";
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
  /** A start or an end is on its way, or the question before it is open. */
  busy: boolean;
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
  // After the action, as when the session ends much later, the focus stays. This
  // runs after the effect above, also for the answer that is rendered with it.
  useEffect(() => {
    if (!focus?.busy) pressed.current = false;
  });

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
            if (event.detail > 1 || latest.current?.() === false) stayOnPage(event);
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

/** Minutes in words, with hours from 60 on. */
export function useDuration() {
  const t = useTranslations("Focus.task");
  return (minutes: number) => {
    const values = { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
    if (!minutes) return t("underMinute");
    if (!values.hours) return t("minutes", values);
    return t(values.minutes ? "hoursMinutes" : "hours", values);
  };
}

type TotalProps = {
  task: { id: string; estimateMinutes?: number | null; subtasks: { id: string }[] };
};

/** The finished focus time of a task, with that of its subtasks. Nothing for none. */
export function FocusTotal({ task }: TotalProps) {
  const t = useTranslations("Focus.task");
  const focus = useTaskFocus();
  const known = !!focus;
  const taskId = task.id;
  const running = [focus?.session, focus?.confirmed].some(
    (session) => session?.taskId === taskId || session?.taskParentId === taskId,
  );
  // What a number was read for. After a change, the old one is not shown.
  const subtasks = task.subtasks.map(({ id }) => id).join();
  const key = `${taskId} ${focus?.changes} ${focus?.confirmed?.id} ${subtasks}`;
  const [read, setRead] = useState<{ key: string; seconds: number }>();
  // One request at a time. What comes up meanwhile is read after it.
  const flying = useRef(false);
  const missed = useRef(false);
  const [again, setAgain] = useState(0);

  useEffect(() => {
    const woken = () => setAgain((count) => count + 1);
    window.addEventListener("focus", woken);
    return () => window.removeEventListener("focus", woken);
  }, []);
  useEffect(() => {
    if (!known) return;
    if (flying.current) {
      missed.current = true;
      return;
    }
    flying.current = true;
    void loadTotal(taskId).then((reply) => {
      flying.current = false;
      if (!("status" in reply)) setRead({ key, seconds: reply.total });
      if (missed.current) setAgain((count) => count + 1);
      missed.current = false;
    });
  }, [known, key, taskId, again]);

  const duration = useDuration();
  const seconds = read?.key === key ? read.seconds : 0;
  const time = seconds ? duration(Math.floor(seconds / 60)) : undefined;

  if (!time && !running) return null;
  return (
    <div>
      {time && (
        <p className="text-sm">
          {task.estimateMinutes
            ? t("totalOfEstimate", { time, estimate: duration(task.estimateMinutes) })
            : t("total", { time })}
        </p>
      )}
      {running && <p className="text-sm text-muted">{t("totalRunning")}</p>}
    </div>
  );
}
