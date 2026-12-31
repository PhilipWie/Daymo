"use client";

// The green panel of the focus page: the timer of the active session, or what is
// needed to start one.
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  focusKinds,
  maxFocusMinutes,
  roundsPerLongBreak,
  type FocusKind,
  type FocusStateView,
  type ListedSessionView,
} from "@/lib/focus";

import type { useFocus } from "./focus-provider";
import { clockText, lengthOf } from "./state";
import { TaskPicker, type ChosenTask } from "./task-picker";

export const panelClass =
  "flex flex-col gap-6 rounded-hero bg-accent p-6 text-on-accent [--focus-ring:var(--accent-ring)] md:gap-7 md:p-10";
const timeClass =
  "font-display text-[clamp(4rem,18vw,13rem)] leading-[0.9] font-bold tracking-[-0.03em] tabular-nums";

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

type Actions = ReturnType<typeof useFocus>;

type TimerProps = {
  session: ListedSessionView;
  state: FocusStateView;
  remaining: number;
  act: Actions["act"];
  onAct: (outcome: Promise<unknown>) => void;
};

export function Timer({ session, state, remaining, act, onAct }: TimerProps) {
  const t = useTranslations("Focus");
  const [asking, setAsking] = useState<string>();
  const keep = useRef<HTMLButtonElement>(null);
  const paused = session.status === "paused";
  const focus = session.kind === "focus";
  const done = doneRounds(state.rounds, !focus);
  const long = done === roundsPerLongBreak - 1;
  const minutes = state.lengths[long ? "longBreakMinutes" : "shortBreakMinutes"];
  const send = (type: "pause" | "resume" | "finish" | "cancel") => {
    onAct(act({ type, id: session.id, version: session.version }));
  };

  return (
    <>
    <section aria-label={t(`heading.${session.kind}`)} className={panelClass}>
      <div className="min-w-0">
        <p className="text-on-accent-muted">
          {t(`heading.${session.kind}`)}
          {paused && ` · ${t("paused")}`}
        </p>
        {focus && (
          <p className="text-2xl leading-tight font-semibold break-words">
            {session.taskInTrash ? t("taskInTrash") : (session.title ?? t("noTask"))}
          </p>
        )}
      </div>
      {/* Not a live region: a screen reader must not say every second. */}
      <p role="timer" aria-live="off" className={timeClass}>
        {clockText(remaining)}
      </p>
      <Rounds done={done} progress={focus ? 1 - remaining / session.plannedSeconds : 0} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-on-accent-muted">
          {focus
            ? t(long ? "roundThenLong" : "roundThenShort", { round: done + 1, count: minutes })
            : t("roundsDone", { count: done })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button data-primary variant="onAccent" onClick={() => send(paused ? "resume" : "pause")}>
            {t(paused ? "resume" : "pause")}
          </Button>
          <Button variant="ghostOnAccent" onClick={() => send("finish")}>
            {t("finish")}
          </Button>
          <Button
            variant="ghostOnAccent"
            aria-haspopup="dialog"
            onClick={() => setAsking(session.id)}
          >
            {t("cancel")}
          </Button>
        </div>
      </div>
    </section>
      {/* Outside the panel, which has its own colour for the focus ring. */}
      {asking === session.id && (
        <Dialog
          open
          onClose={() => setAsking(undefined)}
          title={t("cancelTitle")}
          initialFocus={keep}
        >
          <p className="mb-4 text-text">{t("cancelText")}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button ref={keep} variant="secondary" onClick={() => setAsking(undefined)}>
              {t("cancelKeep")}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setAsking(undefined);
                send("cancel");
              }}
            >
              {t("cancelConfirm")}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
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
  children?: ReactNode;
};

export function StartForm({ state, draft, onDraft, start, onAct }: StartProps) {
  const t = useTranslations("Focus");
  const { report } = useChanges();
  const proposed = draft.task === undefined;
  const chosen = (proposed ? state.lastTask : draft.task) ?? undefined;
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const kind = draft.kind ?? state.suggested;
  const typed = draft.minutes ?? String(state.lengths[lengthOf[kind]]);
  const max = maxFocusMinutes[kind];
  const minutes = Number(typed);
  const usable = Number.isInteger(minutes) && minutes >= 1 && minutes <= max;
  const done = doneRounds(state.rounds, kind !== "focus");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!usable) {
      setInvalid(true);
      input.current?.focus();
      return;
    }
    const task = kind === "focus" ? chosen : undefined;
    const sent = start({
      kind,
      // Without input, the server takes the length of the settings.
      ...(draft.minutes !== undefined && { minutes }),
      ...(task && { taskId: task.id, title: task.title }),
      // A proposed task goes with the answer, so the next press starts without one.
      ...(task &&
        proposed && { onTaskGone: () => report(t("task.goneForm"), undefined, "focus") }),
    });
    onAct(sent);
    if ((await sent) === "ok") onDraft({});
  }

  return (
    <form noValidate onSubmit={submit} aria-label={t("newSession")} className={panelClass}>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">{t("kindLabel")}</legend>
        {focusKinds.map((each) => (
          <label
            key={each}
            className="flex min-h-11 cursor-pointer items-center rounded-control border border-on-accent-muted px-4 font-medium has-checked:bg-on-accent has-checked:font-semibold has-checked:text-accent-deep has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-ring"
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
      <p aria-hidden="true" className={timeClass}>
        {clockText(usable ? minutes * 60 : 0)}
      </p>
      <Rounds done={done} progress={0} />
      <p className="text-on-accent-muted">{t("roundsDone", { count: done })}</p>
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
      <Button data-primary type="submit" variant="onAccent" className="self-start">
        {t("start")}
      </Button>
    </form>
  );
}
