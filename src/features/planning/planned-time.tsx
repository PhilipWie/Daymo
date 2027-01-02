"use client";

// When a task is planned, in words.
import { CalendarRange } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { today } from "@/lib/due-date";
import { formatPlainDate, formatTime, type PlainDate } from "@/lib/format";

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
    const end = new Date(endsAt);
    const endDate = today(end, timeZone);
    const day = (of: PlainDate) =>
      of === today(now, timeZone) ? t("today") : formatPlainDate(of, { locale });
    const settings = { locale, timeZone };
    // Over midnight, the second day is named too.
    const until = `${endDate === date ? "" : `${day(endDate)}, `}${formatTime(end, settings)}`;
    return `${day(date)}, ${formatTime(start, settings)} – ${until}`;
  };
}

const isPast = (planned: PlannedView, now: Date) => Date.parse(planned.endsAt) <= now.getTime();

/** "Planned: today, 14:00 – 14:30 +2", or that it was planned last. */
export function usePlannedLabel() {
  const t = useTranslations("Planning");
  const text = usePlannedText();
  return (planned: PlannedView, timeZone: string, now: Date) => {
    const label = t(isPast(planned, now) ? "past" : "planned", {
      when: text(planned, timeZone, now),
    });
    return planned.more > 0 ? `${label} ${t("more", { count: planned.more })}` : label;
  };
}

type Props = { planned: PlannedView; timeZone: string; now: Date };

/** The last block of a task is muted, and says that it is past. */
export function PlannedTime({ planned, timeZone, now }: Props) {
  const t = useTranslations("Planning");
  const text = usePlannedText();
  const past = isPast(planned, now);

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
