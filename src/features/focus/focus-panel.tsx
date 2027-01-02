"use client";

// The timer as the line at the top of the focus page, and the parts that it
// shares with the full screen view.
import { Maximize, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { useChanges } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-class";
import { Dialog } from "@/components/ui/dialog";
import {
  focusKinds,
  maxFocusMinutes,
  roundsPerLongBreak,
  type FocusKind,
  type FocusStateView,
  type ListedSessionView,
} from "@/lib/focus";

import type { StartChoice, useFocus } from "./focus-provider";
import { clockText, lengthOf } from "./state";
import { TaskPicker, type ChosenTask } from "./task-picker";

const timeClass = "font-display text-5xl leading-none font-bold tracking-[-0.02em] tabular-nums";

/** One segment for each round, the current one filled as far as it has come. */
export function Rounds({ done, progress }: { done: number; progress: number }) {
  return (
    <div aria-hidden="true" className="grid grid-cols-4 gap-1.5">
      {Array.from({ length: roundsPerLongBreak }, (_, index) => (
        <svg key={index} className="h-2.5 w-full rounded-full bg-accent-deep">
          <rect
            height="100%"
            width={`${index < done ? 100 : index === done ? progress * 100 : 0}%`}
            className="fill-accent-ring"
          />
        </svg>
      ))}
    </div>
  );
}

/** The rounds that are done, all four during the long break after them. */
export function doneRounds(rounds: number, onBreak: boolean) {
  const done = rounds % roundsPerLongBreak;
  return done === 0 && rounds > 0 && onBreak ? roundsPerLongBreak : done;
}

/** The round in words. Without a focus session, the rounds that are done. */
export function RoundsText({
  state,
  done,
  focus,
  className = "text-on-accent-muted",
}: {
  state: FocusStateView;
  done: number;
  focus: boolean;
  className?: string;
}) {
  const t = useTranslations("Focus");
  const long = done === roundsPerLongBreak - 1;
  const minutes = state.lengths[long ? "longBreakMinutes" : "shortBreakMinutes"];
  return (
    <p className={className}>
      {focus
        ? t(long ? "roundThenLong" : "roundThenShort", { round: done + 1, count: minutes })
        : t("roundsDone", { count: done })}
    </p>
  );
}

type Actions = ReturnType<typeof useFocus>;

type SessionAction = "pause" | "resume" | "finish" | "cancel";

/** Sends an action on the session that is shown. */
export const sessionSender =
  (session: ListedSessionView, act: Actions["act"], onAct: (outcome: Promise<unknown>) => void) =>
  (type: SessionAction) => {
    onAct(act({ type, id: session.id, version: session.version }));
  };

/** The kind of the session, whether it is paused, and its task. */
export function SessionName({
  session,
  id,
  className = "",
}: {
  session: ListedSessionView;
  id?: string;
  className?: string;
}) {
  const t = useTranslations("Focus");
  return (
    <div className={`min-w-0 ${className}`}>
      <p id={id} className="text-on-accent-muted">
        {t(`heading.${session.kind}`)}
        {session.status === "paused" && ` · ${t("paused")}`}
      </p>
      {session.kind === "focus" && (
        <p className="text-2xl leading-tight font-semibold break-words">
          {session.taskInTrash ? t("taskInTrash") : (session.title ?? t("noTask"))}
        </p>
      )}
    </div>
  );
}

/** Pause or resume, finish and cancel. Cancel only asks, see `CancelQuestion`. */
export function SessionButtons({
  session,
  send,
  onCancel,
  onAccent,
}: {
  session: ListedSessionView;
  send: (type: SessionAction) => void;
  onCancel: () => void;
  /** In the colours of the full screen view. */
  onAccent?: boolean;
}) {
  const t = useTranslations("Focus");
  const paused = session.status === "paused";
  return (
    <>
      <Button
        data-primary
        variant={onAccent ? "onAccent" : "primary"}
        onClick={() => send(paused ? "resume" : "pause")}
      >
        {t(paused ? "resume" : "pause")}
      </Button>
      <Button variant={onAccent ? "ghostOnAccent" : "secondary"} onClick={() => send("finish")}>
        {t("finish")}
      </Button>
      <Button
        variant={onAccent ? "ghostOnAccent" : "quiet"}
        aria-haspopup="dialog"
        onClick={onCancel}
      >
        {t("cancel")}
      </Button>
    </>
  );
}

export function CancelQuestion({
  onKeep,
  onConfirm,
}: {
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations("Focus");
  const keep = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onClose={onKeep} title={t("cancelTitle")} initialFocus={keep}>
      <p className="mb-4 text-text">{t("cancelText")}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button ref={keep} variant="secondary" onClick={onKeep}>
          {t("cancelKeep")}
        </Button>
        <Button variant="danger" onClick={onConfirm}>
          {t("cancelConfirm")}
        </Button>
      </div>
    </Dialog>
  );
}

type TimerProps = {
  session: ListedSessionView;
  state: FocusStateView;
  remaining: number;
  act: Actions["act"];
  onAct: (outcome: Promise<unknown>) => void;
  onFullScreen: () => void;
};

export function Timer({ session, state, remaining, act, onAct, onFullScreen }: TimerProps) {
  const t = useTranslations("Focus");
  const [asking, setAsking] = useState<string>();
  const focus = session.kind === "focus";
  const done = doneRounds(state.rounds, !focus);
  const send = sessionSender(session, act, onAct);

  return (
    <>
      <section aria-label={t(`heading.${session.kind}`)} className="flex flex-col gap-1">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div>
            <p className="text-sm text-muted">
              {t(`heading.${session.kind}`)}
              {session.status === "paused" && ` · ${t("paused")}`}
            </p>
            {/* Not a live region: a screen reader must not say every second. */}
            <p role="timer" aria-live="off" className={timeClass}>
              {clockText(remaining)}
            </p>
          </div>
          {focus && (
            <p className="max-w-full min-w-0 self-center font-medium break-words">
              {session.taskInTrash ? t("taskInTrash") : (session.title ?? t("noTask"))}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <SessionButtons session={session} send={send} onCancel={() => setAsking(session.id)} />
            <Button
              data-full-screen
              variant="icon"
              aria-label={t("fullScreen.open")}
              title={t("fullScreen.open")}
              onClick={onFullScreen}
            >
              <Maximize aria-hidden="true" className="size-5" />
            </Button>
          </div>
        </div>
        <RoundsText state={state} done={done} focus={focus} className="text-sm text-muted" />
      </section>
      {asking === session.id && (
        <CancelQuestion
          onKeep={() => setAsking(undefined)}
          onConfirm={() => {
            setAsking(undefined);
            send("cancel");
          }}
        />
      )}
    </>
  );
}

/** What a start sends along for its task. Only a focus session has one. */
export function taskOfStart(
  kind: FocusKind,
  task: ChosenTask | undefined,
  /** It was proposed, not chosen. */
  proposed: boolean,
  onGone: () => void,
): Pick<StartChoice, "taskId" | "title" | "onTaskGone"> {
  if (kind !== "focus" || !task) return {};
  // A proposed task goes with the answer, so the next press starts without one.
  return { taskId: task.id, title: task.title, ...(proposed && { onTaskGone: onGone }) };
}

/** What was chosen. What is not follows the suggestion and the settings. */
export type Draft = {
  kind?: FocusKind;
  minutes?: string;
  /** Null once it was removed, else the one of the last session is proposed. */
  task?: ChosenTask | null;
};

type StartProps = {
  state: FocusStateView;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  start: Actions["start"];
  onAct: (outcome: Promise<unknown>) => void;
};

/** The length, what it is for and the start. A dialog changes both. */
export function StartForm({ state, draft, onDraft, start, onAct }: StartProps) {
  const t = useTranslations("Focus");
  const { report } = useChanges();
  const proposed = draft.task === undefined;
  const chosen = (proposed ? state.lastTask : draft.task) ?? undefined;
  const [open, setOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const kind = draft.kind ?? state.suggested;
  const typed = draft.minutes ?? String(state.lengths[lengthOf[kind]]);
  const max = maxFocusMinutes[kind];
  const minutes = Number(typed);
  const usable = Number.isInteger(minutes) && minutes >= 1 && minutes <= max;
  const done = doneRounds(state.rounds, kind !== "focus");
  const name = kind === "focus" ? t("focusTime") : t(`kind.${kind}`);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!usable) {
      // At once, so that the field has its error when it gets the focus.
      flushSync(() => {
        setOpen(true);
        setInvalid(true);
      });
      input.current?.focus();
      return;
    }
    setOpen(false);
    const sent = start({
      kind,
      // Without input, the server takes the length of the settings.
      ...(draft.minutes !== undefined && { minutes }),
      ...taskOfStart(kind, chosen, proposed, () =>
        report(t("task.goneForm"), undefined, "focus"),
      ),
    });
    onAct(sent);
    if ((await sent) === "ok") onDraft({});
  }

  return (
    <section aria-label={t("newSession")} className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div>
        <p className="text-sm text-muted">{name}</p>
        <div className="flex items-center gap-2">
          <p className={timeClass}>{clockText(usable ? minutes * 60 : 0)}</p>
          <Button
            variant="quiet"
            className="w-11 px-0! text-text-strong!"
            aria-haspopup="dialog"
            aria-label={t("setup")}
            title={t("setup")}
            onClick={() => setOpen(true)}
          >
            <SlidersHorizontal aria-hidden="true" className="size-5" />
          </Button>
        </div>
      </div>
      {kind === "focus" && (
        <p className="max-w-full min-w-0 self-center text-sm break-words text-muted">
          {chosen?.title ?? t("noTask")}
        </p>
      )}
      <Button data-primary className="px-8!" onClick={() => void submit()}>
        {t("start")}
      </Button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} title={t("setup")}>
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            <fieldset className="flex flex-wrap gap-2">
              <legend className="sr-only">{t("kindLabel")}</legend>
              {focusKinds.map((each) => (
                <label
                  key={each}
                  className="flex min-h-11 cursor-pointer items-center rounded-control border border-input px-4 font-medium has-checked:border-accent has-checked:bg-accent-soft has-checked:font-semibold has-checked:text-accent-soft-ink has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring"
                >
                  <input
                    type="radio"
                    name="kind"
                    className="sr-only"
                    checked={kind === each}
                    onChange={() => {
                      setInvalid(false);
                      onDraft({ ...draft, kind: each, minutes: undefined });
                    }}
                  />
                  {t(`kind.${each}`)}
                </label>
              ))}
            </fieldset>
            <div className="flex flex-col gap-1">
              <label htmlFor="focus-minutes" className="font-medium">
                {t("minutes")}
              </label>
              <input
                ref={input}
                id="focus-minutes"
                type="number"
                inputMode="numeric"
                min={1}
                max={max}
                value={typed}
                aria-invalid={invalid && !usable ? true : undefined}
                aria-describedby={invalid && !usable ? "focus-minutes-error" : undefined}
                onChange={(event) => onDraft({ ...draft, kind, minutes: event.target.value })}
                className="min-h-11 w-28 rounded-control border border-input bg-surface px-3 text-text"
              />
              {invalid && !usable && (
                <p
                  id="focus-minutes-error"
                  role="alert"
                  className="self-start rounded-chip bg-danger-soft px-2.5 py-1 text-sm font-semibold text-danger-ink"
                >
                  {t("minutesError", { max })}
                </p>
              )}
            </div>
            {kind === "focus" && (
              <TaskPicker
                task={chosen}
                onChange={(task) => onDraft({ ...draft, task: task ?? null })}
              />
            )}
            <p className="text-sm text-muted">{t("roundsDone", { count: done })}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link href="/settings" className={buttonClass("quiet")}>
                {t("lengths.change")}
              </Link>
              <Button type="submit">{t("start")}</Button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
