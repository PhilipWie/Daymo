"use client";

// The day as a band from left to right: events and time blocks in their lanes,
// and a marker for now. What has whole days stands above it.
import { useLocale, useTranslations } from "next-intl";
import { useLayoutEffect, useRef } from "react";

import { softClasses } from "@/components/ui/color-dot";
import { agendaDays } from "@/features/calendar/agenda";
import { Entry, itemKey, type OpenEvent } from "@/features/calendar/entry";
import { layoutDay } from "@/features/calendar/layout";
import { Positioned } from "@/features/calendar/positioned";
import { eventKey, type EventView } from "@/features/calendar/types";
import { formatPlainTime, formatTime, type PlainDate } from "@/lib/format";
import { colorName } from "@/lib/project-colors";
import { localTimeAt } from "@/lib/time-zone";

/** The hours that are always there, in minutes of the day. */
const FROM = 8 * 60;
const TO = 21 * 60;
/** Shorter entries are drawn this long, so that they can be read and pressed. */
const MIN_MINUTES = 45;

type Props = {
  events: EventView[];
  day: PlainDate;
  timeZone: string;
  now: Date;
  onOpen: OpenEvent;
};

export function Ribbon({ events, day, timeZone, now, onOpen }: Props) {
  const t = useTranslations("Today");
  const calendar = useTranslations("Calendar");
  const planning = useTranslations("Planning");
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);

  const items = agendaDays(events, [], [day], { locale, timeZone })[0]!.items;
  const above = items.filter((item) => item.kind !== "timed");
  const times = new Map(
    items.flatMap((item) => (item.kind === "timed" ? [[eventKey(item.event), item.time]] : [])),
  );
  const pieces = layoutDay(events, day, timeZone, MIN_MINUTES);
  const from = Math.floor(Math.min(FROM, ...pieces.map(({ start }) => start)) / 60) * 60;
  const to = Math.ceil(Math.max(TO, ...pieces.map(({ end }) => end)) / 60) * 60;
  const length = to - from;
  const hours = length / 60;
  const lanes = Math.max(1, ...pieces.map(({ columns }) => columns));
  const local = localTimeAt(now, timeZone);
  const minute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14));
  const shownNow = minute >= from && minute <= to;

  useLayoutEffect(() => {
    const element = track.current!;
    element.style.setProperty("min-width", `${hours * 4.5}rem`);
    element.style.setProperty("height", `${Math.max(9, 1.75 + lanes * 4)}rem`);
    if (scrolled.current) return;
    scrolled.current = true;
    // Where it does not fit, as on a phone, it starts at the present time.
    const at = Math.min(Math.max(minute - from, 0), length);
    scroller.current!.scrollLeft = (at / length) * element.offsetWidth - 32;
  }, [hours, lanes, minute, from, length]);

  return (
    <section aria-label={t("ribbon")} className="rounded-panel bg-surface p-4 shadow-card">
      {above.length > 0 && (
        <ul aria-label={calendar("allDayList")} className="mb-3 flex flex-wrap gap-1">
          {above.map((item) => (
            <li key={itemKey(item)} className="max-w-full min-w-0">
              <Entry item={item} onOpen={onOpen} variant="chip" />
            </li>
          ))}
        </ul>
      )}
      {pieces.length === 0 && above.length === 0 && (
        <p className="mb-3 text-muted">{t("noEntries")}</p>
      )}
      <div
        ref={scroller}
        role="group"
        aria-label={t("ribbon")}
        // It scrolls, so it has to be reachable with the keyboard.
        tabIndex={0}
        data-ribbon
        className="overflow-x-auto rounded-control"
      >
        <div ref={track} className="relative">
          <div aria-hidden="true" className="absolute inset-0">
            {Array.from({ length: hours }, (_, index) => {
              const hour = from / 60 + index;
              return (
                <Positioned
                  key={hour}
                  unit="parts"
                  box={{ top: 0, height: 1, left: index / hours, width: 1 / hours }}
                  className="border-l border-border pl-1.5 text-[0.8125rem] leading-4 text-muted"
                >
                  {formatPlainTime(`${String(hour).padStart(2, "0")}:00`, { locale })}
                </Positioned>
              );
            })}
          </div>
          <ul aria-label={t("entries")} className="absolute inset-x-0 top-7 bottom-0">
            {pieces.map(({ event, start, end, column, columns }) => {
              const { block } = event;
              const color = block
                ? softClasses[colorName(block.projectColor ?? "")]
                : "bg-accent-soft text-accent-soft-ink";
              return (
                <Positioned
                  as="li"
                  unit="parts"
                  key={eventKey(event)}
                  box={{
                    top: column / columns,
                    height: 1 / columns,
                    left: (start - from) / length,
                    width: (end - start) / length,
                  }}
                  className="p-px"
                >
                  <button
                    type="button"
                    data-event={eventKey(event)}
                    data-event-id={event.id}
                    aria-disabled={event.pending || undefined}
                    onClick={() => {
                      if (!event.pending) onOpen(event);
                    }}
                    className={`flex size-full min-h-11 cursor-pointer flex-col justify-between overflow-hidden rounded-item px-2 py-1.5 text-left text-sm leading-[18px] hover:brightness-95 aria-disabled:cursor-default aria-disabled:opacity-60 ${color}`}
                  >
                    <span
                      className={`w-full truncate font-semibold ${block?.completed ? "line-through" : ""}`}
                    >
                      {block && <span className="sr-only">{planning("plannedTask")}: </span>}
                      {event.occurrenceDate && (
                        <span className="sr-only">{calendar("repeats")}: </span>
                      )}
                      {event.title}
                      {block?.completed && <span className="sr-only">, {planning("done")}</span>}
                    </span>{" "}
                    <span className="w-full truncate">{times.get(eventKey(event))}</span>
                  </button>
                </Positioned>
              );
            })}
          </ul>
          {shownNow && (
            <Positioned
              unit="parts"
              box={{ top: 0, height: 1, left: (minute - from) / length }}
              className="pointer-events-none w-0.5 bg-text"
              data-now
            >
              <span className="absolute top-0 -left-6 w-12 rounded-chip bg-text text-center text-[0.8125rem] leading-5 font-semibold text-surface">
                <span aria-hidden="true">{formatTime(now, { locale, timeZone })}</span>
                <span className="sr-only">
                  {t("now", { time: formatTime(now, { locale, timeZone }) })}
                </span>
              </span>
            </Positioned>
          )}
        </div>
      </div>
    </section>
  );
}
