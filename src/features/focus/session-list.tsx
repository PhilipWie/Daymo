"use client";

// All sessions of the period, folded away, the newest first and under their day.
import { ChevronDown, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { focusBeside } from "@/components/focus-beside";
import { today } from "@/lib/due-date";
import { elapsedSeconds, isActive, type ListedSessionView } from "@/lib/focus";
import { formatPlainDate, formatTime } from "@/lib/format";

type Props = {
  sessions: ListedSessionView[];
  timeZone: string;
  onRemove: (session: ListedSessionView, name: string) => void;
};

/** How many are drawn at first, and how many more at each press. */
export const SHOWN = 30;

const minutesOf = (seconds: number) => Math.floor(seconds / 60);

export function SessionList({ sessions, timeZone, onRemove }: Props) {
  const t = useTranslations("Focus");
  const locale = useLocale();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(SHOWN);
  const time = (instant: string) => formatTime(new Date(instant), { locale, timeZone });

  const days = new Map<string, ListedSessionView[]>();
  for (const session of sessions.toReversed().slice(0, shown)) {
    const date = today(new Date(session.startedAt), timeZone);
    days.set(date, [...(days.get(date) ?? []), session]);
  }

  // Also stays once the last one is removed while open, where the focus is.
  if (sessions.length === 0 && !open) return null;

  return (
    <section className="border-t border-border pt-2">
      <h2>
        <button
          type="button"
          data-sessions
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control text-sm font-semibold text-muted"
        >
          {t("allSessions")}
          <ChevronDown aria-hidden="true" className={`size-4 ${open ? "rotate-180" : ""}`} />
        </button>
      </h2>
      <div id={id} hidden={!open} className="flex flex-col gap-4 pt-2">
        {[...days].map(([date, entries]) => (
          <div key={date}>
            <h3 className="text-sm font-semibold">
              {formatPlainDate(date, {
                locale,
                options: { weekday: "long", day: "numeric", month: "long" },
              })}
            </h3>
            <ul>
              {entries.map((session) => {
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
                  <li
                    key={session.id}
                    className="flex min-h-14 items-center gap-3 border-b border-border py-1.5"
                  >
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
                          focusBeside(event.currentTarget, "[data-sessions]");
                          onRemove(session, name);
                        }}
                      >
                        <Trash2 aria-hidden="true" className="size-5" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {sessions.length > shown && (
          <Button variant="secondary" className="self-start" onClick={() => setShown(shown + SHOWN)}>
            {t("showMore")}
          </Button>
        )}
      </div>
    </section>
  );
}
