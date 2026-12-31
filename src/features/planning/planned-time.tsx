"use client";

// When a task is planned, in words.
import { CalendarRange } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { today } from "@/lib/due-date";
import { formatPlainDate, formatTime } from "@/lib/format";

import type { PlannedView } from "./types";

/** "today, 14:00 – 14:30" */
export function usePlannedText() {
  const t = useTranslations("Planning");
  const locale = useLocale();
  return (
    { startsAt, endsAt }: { startsAt: string; endsAt: string },
    timeZone: string,
    now: Date,
  ) => {
    const start = new Date(startsAt);
    const date = today(start, timeZone);
    const day = date === today(now, timeZone) ? t("today") : formatPlainDate(date, { locale });
    const settings = { locale, timeZone };
    return `${day}, ${formatTime(start, settings)} – ${formatTime(new Date(endsAt), settings)}`;
  };
}

type Props = { planned: PlannedView; timeZone: string; now: Date };

/** The last block of a task is muted, and says that it is past. */
export function PlannedTime({ planned, timeZone, now }: Props) {
  const t = useTranslations("Planning");
  const text = usePlannedText();
  const past = Date.parse(planned.endsAt) <= now.getTime();

  return (
    <span className={`inline-flex min-w-0 items-center gap-1 ${past ? "text-muted" : "text-text"}`}>
      <CalendarRange aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 break-words">
        {t(past ? "past" : "planned", { when: text(planned, timeZone, now) })}
      </span>
      {planned.more > 0 && (
        <>
          <span aria-hidden="true">{t("more", { count: planned.more })}</span>
          <span className="sr-only">{t("moreLabel", { count: planned.more })}</span>
        </>
      )}
    </span>
  );
}
