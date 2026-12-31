"use client";

// The small focus panel beside the tasks of today.
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-class";
import { doneRounds, Rounds } from "@/features/focus/focus-panel";
import { useFocus } from "@/features/focus/focus-provider";
import { clockText, focusSeconds, type FocusSnapshot } from "@/features/focus/state";
import { useRemaining } from "@/features/focus/use-remaining";

export function TodayFocus({ initial }: { initial: FocusSnapshot }) {
  const t = useTranslations("Today");
  const focus = useTranslations("Focus");
  const { snapshot = initial, offset, start, act } = useFocus(initial);
  const { state, day = [] } = snapshot;
  const { session } = state;
  const remaining = useRemaining(session, offset, state.now);

  // After a start or an end the buttons are others. The focus goes to the new one.
  const panel = useRef<HTMLElement>(null);
  const [acted, setActed] = useState(false);
  const active = !!session;
  useEffect(() => {
    if (!acted) return;
    const at = document.activeElement;
    if (at && at !== document.body && at.tagName !== "MAIN") return;
    panel.current?.querySelector<HTMLElement>("[data-primary]")?.focus();
  }, [active, acted]);

  const paused = session?.status === "paused";
  const send = (type: "pause" | "resume" | "finish") => {
    setActed(true);
    void act({ type, id: session!.id, version: session!.version });
  };

  return (
    <section
      ref={panel}
      aria-label={t("focus")}
      className="flex min-w-0 flex-col gap-5 rounded-hero bg-accent p-6 text-on-accent [--focus-ring:var(--accent-ring)]"
    >
      {session && (
        <>
          <div className="min-w-0">
            <p className="text-on-accent-muted">
              {focus(`heading.${session.kind}`)}
              {paused && ` · ${focus("paused")}`}
            </p>
            {session.kind === "focus" && (
              <p className="text-xl leading-tight font-semibold break-words">
                {session.taskInTrash
                  ? focus("taskInTrash")
                  : (session.title ?? focus("noTask"))}
              </p>
            )}
          </div>
          <p
            role="timer"
            aria-live="off"
            className="font-display text-[4.5rem] leading-none font-bold tabular-nums max-[22rem]:text-6xl"
          >
            {clockText(remaining)}
          </p>
          <Rounds
            done={doneRounds(state.rounds, session.kind !== "focus")}
            progress={session.kind === "focus" ? 1 - remaining / session.plannedSeconds : 0}
          />
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {session ? (
          <>
            <Button data-primary variant="onAccent" onClick={() => send(paused ? "resume" : "pause")}>
              {focus(paused ? "resume" : "pause")}
            </Button>
            <Button variant="ghostOnAccent" onClick={() => send("finish")}>
              {focus("finish")}
            </Button>
          </>
        ) : (
          <Button
            data-primary
            variant="onAccent"
            onClick={() => {
              setActed(true);
              void start({ kind: "focus" });
            }}
          >
            {t("focusStart")}
          </Button>
        )}
        <Link href="/focus" className={buttonClass("ghostOnAccent")}>
          {focus("task.toTimer")}
        </Link>
      </div>
      <p>{t("focusTotal", { count: Math.floor(focusSeconds(day) / 60) })}</p>
    </section>
  );
}
