"use client";

// The day as a vertical schedule beside the list, from `md` up: the time grid of
// the calendar for one day, with its ways to open, create and move entries.
import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { agendaDays } from "@/features/calendar/agenda";
import { newTaskAt, openingHour, type NewAt } from "@/features/calendar/opening";
import { TimeGrid } from "@/features/calendar/time-grid";
import type { CalendarSnapshot, EntryView } from "@/features/calendar/types";
import { DragContext, useCalendarDrag } from "@/features/calendar/use-drag";
import { ZoomKeys } from "@/features/calendar/zoom-controls";
import { useTasks } from "@/features/tasks/tasks-provider";
import type { PlainDate } from "@/lib/format";
import { localTimeAt } from "@/lib/time-zone";

type Props = {
  calendar: CalendarSnapshot;
  /** Its tasks, as they are drawn. */
  events: EntryView[];
  day: PlainDate;
  now: Date;
  /** What is shown is of an earlier day. */
  loading: boolean;
  onOpen: (event: EntryView) => void;
  className?: string;
};

export function DayPlan({ calendar, events, day, now, loading, onOpen, className = "" }: Props) {
  const t = useTranslations("Today");
  const common = useTranslations("Common");
  const text = useTranslations("Calendar");
  const locale = useLocale();
  const { openNew } = useTasks();
  const { drag } = useCalendarDrag(calendar);
  const { timeZone } = calendar;
  const create = (at: NewAt) => openNew(null, newTaskAt(at, timeZone), { prefilled: true });
  const days = agendaDays(events, [day], { locale, timeZone });
  const local = localTimeAt(now, timeZone);

  return (
    <DragContext value={drag}>
      <section aria-label={t("dayPlan")} className={`flex min-w-0 flex-col gap-3 ${className}`}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            {days[0]!.items.length === 0 &&
              (loading ? (
                <p role="status" className="flex items-center gap-2 text-muted">
                  <Spinner />
                  {common("loading")}
                </p>
              ) : (
                <p className="text-muted">{t("noEntries")}</p>
              ))}
          </div>
          {/* The way with the keyboard, as free places cannot get the focus. */}
          <Button
            variant="soft"
            data-new-event
            onClick={() => create("now")}
            className="shrink-0"
          >
            <Plus aria-hidden="true" className="size-5" />
            {text("newEntry")}
          </Button>
        </div>
        <TimeGrid
          // Another day opens at its own hour.
          key={day}
          days={days}
          events={events}
          timeZone={timeZone}
          today={day}
          chosen={day}
          nowMinute={Number(local.slice(11, 13)) * 60 + Number(local.slice(14))}
          openAt={openingHour(events, [day], timeZone, now)}
          onOpen={onOpen}
          onNew={create}
          plain
          className="min-h-0 flex-1"
        />
        <ZoomKeys />
      </section>
    </DragContext>
  );
}
