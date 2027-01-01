"use client";

// The day as a vertical schedule beside the list, from `md` up: the time grid of
// the calendar for one day, with its ways to open, create and move entries.
import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { agendaDays } from "@/features/calendar/agenda";
import { useCalendarContext } from "@/features/calendar/calendar-provider";
import { DropQuestionDialog } from "@/features/calendar/drop-question";
import { openingHour } from "@/features/calendar/opening";
import { TimeGrid } from "@/features/calendar/time-grid";
import type { CalendarSnapshot, EventView } from "@/features/calendar/types";
import { DragContext, useCalendarDrag } from "@/features/calendar/use-drag";
import { ZoomKeys } from "@/features/calendar/zoom-controls";
import type { PlainDate } from "@/lib/format";
import { localTimeAt } from "@/lib/time-zone";

type Props = {
  calendar: CalendarSnapshot;
  day: PlainDate;
  now: Date;
  /** What is shown is of an earlier day. */
  loading: boolean;
  onOpen: (event: EventView) => void;
  className?: string;
};

export function DayPlan({ calendar, day, now, loading, onOpen, className = "" }: Props) {
  const t = useTranslations("Today");
  const common = useTranslations("Common");
  const text = useTranslations("Calendar");
  const locale = useLocale();
  const { events: editing } = useCalendarContext();
  const { drag, question, closeQuestion } = useCalendarDrag(calendar);
  const { events, timeZone } = calendar;
  // No due tasks above the axis: the list has them, and a planned one is here as
  // its block.
  const days = agendaDays(events, [], [day], { locale, timeZone });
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
            onClick={() => editing.openNew("now")}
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
          onNew={editing.openNew}
          plain
          className="min-h-0 flex-1"
        />
        <ZoomKeys />
      </section>
      {/* Not in the section: phones hide that, and an open dialog in it would block the page. */}
      <DropQuestionDialog question={question} onClose={closeQuestion} />
    </DragContext>
  );
}
