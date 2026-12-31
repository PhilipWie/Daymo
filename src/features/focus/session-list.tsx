"use client";

// The sessions that started today, and how long they took without pauses.
import { Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import { cardClass } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { focusBeside } from "@/components/focus-beside";
import { elapsedSeconds, isActive, type ListedSessionView } from "@/lib/focus";
import { formatTime } from "@/lib/format";

import type { useFocus } from "./focus-provider";

type Props = {
  sessions: ListedSessionView[];
  timeZone: string;
  act: ReturnType<typeof useFocus>["act"];
};

const minutesOf = (seconds: number) => Math.floor(seconds / 60);

export function SessionList({ sessions, timeZone, act }: Props) {
  const t = useTranslations("Focus");
  const locale = useLocale();
  const id = useId();
  const time = (instant: string) => formatTime(new Date(instant), { locale, timeZone });
  const total = sessions.reduce(
    (sum, session) =>
      session.kind === "focus" && session.status === "completed"
        ? sum + elapsedSeconds(session, session.endedAt!)
        : sum,
    0,
  );

  return (
    <section aria-labelledby={id} className="min-w-0">
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2 px-1">
        <h2 id={id} tabIndex={-1} data-today className="font-display text-xl font-semibold">
          {t("today")}
        </h2>
        <p className="text-muted">{t("total", { count: minutesOf(total) })}</p>
      </div>
      <div className={cardClass}>
        {sessions.length === 0 ? (
          <p className="px-3.5 py-4 text-muted">{t("noSessions")}</p>
        ) : (
          <ul>
            {sessions.toReversed().map((session) => {
              const name =
                session.kind !== "focus"
                  ? t(`kind.${session.kind}`)
                  : session.taskInTrash
                    ? t("taskInTrash")
                    : (session.title ?? t("noTask"));
              const span = session.endedAt
                ? t("span", { from: time(session.startedAt), to: time(session.endedAt) })
                : t("since", { from: time(session.startedAt) });
              return (
                <li key={session.id} className="flex min-h-15 items-center gap-3 py-1.5 pl-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium break-words">{name}</p>
                    <p className="text-sm text-muted tabular-nums">{span}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {session.status !== "completed" && (
                      <Pill tone={isActive(session.status) ? "accent" : "neutral"}>
                        {t(`status.${session.status}`)}
                      </Pill>
                    )}
                    {!isActive(session.status) && (
                      <Pill>
                        {t("duration", {
                          count: minutesOf(elapsedSeconds(session, session.endedAt!)),
                        })}
                      </Pill>
                    )}
                  </div>
                  {isActive(session.status) ? (
                    <span className="w-11 shrink-0" />
                  ) : (
                    <Button
                      variant="icon"
                      aria-label={t("remove", { name, time: time(session.startedAt) })}
                      onClick={(event) => {
                        focusBeside(event.currentTarget, "[data-today]");
                        void act(
                          { type: "remove", id: session.id, version: session.version },
                          name,
                        );
                      }}
                    >
                      <Trash2 aria-hidden="true" className="size-5" />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
