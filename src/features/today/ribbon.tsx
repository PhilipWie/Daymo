"use client";

// The day as a band from left to right: events and time blocks in their lanes,
// and a marker for now. What has whole days stands above it. A click on a free
// place of the band, or the button above it, makes a new entry.
import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";

import { Button } from "@/components/ui/button";
import { softClasses } from "@/components/ui/color-dot";
import { Spinner } from "@/components/ui/spinner";
import { agendaDays } from "@/features/calendar/agenda";
import type { useCalendarContext } from "@/features/calendar/calendar-provider";
import { Entry, itemKey, type OpenEvent } from "@/features/calendar/entry";
import { isFree, useFreePlace } from "@/features/calendar/free-place";
import { layoutDay } from "@/features/calendar/layout";
import { Positioned } from "@/features/calendar/positioned";
import { eventKey, type EventView } from "@/features/calendar/types";
import { formatPlainTime, formatTime, type PlainDate } from "@/lib/format";
import { colorName } from "@/lib/project-colors";
import { localTimeAt } from "@/lib/time-zone";

import { halfHourAt } from "./model";

/** The hours that are always there, in minutes of the day. */
const FROM = 8 * 60;
const TO = 21 * 60;
/** Shorter entries are drawn this long, so that they can be read and pressed. */
const MIN_MINUTES = 45;
/** Nearer to an end of the range than this, the label of now stands beside its marker. */
const LABEL_MINUTES = 30;

type Props = {
  events: EventView[];
  day: PlainDate;
  timeZone: string;
  now: Date;
  /** The entries of this day have not arrived yet. */
  loading: boolean;
  onOpen: OpenEvent;
  /** Opens the dialog of a new entry. */
  onNew: ReturnType<typeof useCalendarContext>["events"]["openNew"];
};

export function Ribbon({ events, day, timeZone, now, loading, onOpen, onNew }: Props) {
  const t = useTranslations("Today");
  const common = useTranslations("Common");
  const calendar = useTranslations("Calendar");
  const planning = useTranslations("Planning");
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  const free = useFreePlace();
  const [hint, setHint] = useState<number>();

  const items = agendaDays(events, [], [day], { locale, timeZone })[0]!.items;
  const above = items.filter((item) => item.kind !== "timed");
  const times = new Map(
    items.flatMap((item) => (item.kind === "timed" ? [[eventKey(item.event), item.time]] : [])),
  );
  const pieces = layoutDay(events, day, timeZone, MIN_MINUTES);
  const local = localTimeAt(now, timeZone);
  const minute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14));
  // The present minute is within the hours, and not on their right edge.
  const from = Math.floor(Math.min(FROM, minute, ...pieces.map(({ start }) => start)) / 60) * 60;
  const to = Math.ceil(Math.max(TO, minute + 1, ...pieces.map(({ end }) => end)) / 60) * 60;
  const length = to - from;
  const hours = length / 60;
  const lanes = Math.max(1, ...pieces.map(({ columns }) => columns));
  const label =
    minute - from < LABEL_MINUTES ? "left-0" : to - minute < LABEL_MINUTES ? "right-0" : "-left-6";

  useLayoutEffect(() => {
    const element = track.current!;
    element.style.setProperty("min-width", `${hours * 4.5}rem`);
    element.style.setProperty("height", `${Math.max(9, 1.75 + lanes * 4)}rem`);
    if (scrolled.current) return;
    // Where it does not fit, it starts at the present time.
    // Disconnected after the first scroll that works.
    let observer: ResizeObserver | undefined = undefined;
    const scroll = () => {
      // Hidden at this width, as on a phone, so it cannot scroll yet.
      if (scrolled.current) return;
      if (!scroller.current!.clientWidth && typeof ResizeObserver !== "undefined") return;
      scrolled.current = true;
      const at = Math.min(Math.max(minute - from, 0), length);
      scroller.current!.scrollLeft = (at / length) * element.offsetWidth - 32;
      observer?.disconnect();
    };
    scroll();
    if (scrolled.current) return;
    observer = new ResizeObserver(scroll);
    observer.observe(scroller.current!);
    return () => observer?.disconnect();
  }, [hours, lanes, minute, from, length]);

  /** The half hour under the pointer. */
  function halfHour({ clientX, currentTarget }: MouseEvent<HTMLElement>) {
    const { left, width } = currentTarget.getBoundingClientRect();
    return halfHourAt(clientX - left, width, from, to);
  }

  return (
    <section aria-label={t("ribbon")} className="rounded-panel border border-border bg-surface p-4 shadow-card">
      <div className="mb-3 flex items-start gap-3">
        <div className="min-w-0 flex-1 self-center">
          {above.length > 0 && (
            <ul aria-label={calendar("allDayList")} className="flex flex-wrap gap-1">
              {above.map((item) => (
                <li key={itemKey(item)} className="max-w-full min-w-0">
                  <Entry item={item} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          )}
          {pieces.length === 0 &&
            above.length === 0 &&
            (loading ? (
              <p className="flex items-center gap-2 text-muted">
                <Spinner />
                {common("loading")}
              </p>
            ) : (
              <p className="text-muted">{t("noEntries")}</p>
            ))}
        </div>
        {/* Only the plus on phones, where the entries need the room. */}
        <Button
          variant="soft"
          data-new-event
          onClick={() => onNew("now")}
          className="shrink-0 max-md:w-11 max-md:px-0!"
        >
          <Plus aria-hidden="true" className="size-5" />
          <span className="max-md:sr-only">{calendar("newEntry")}</span>
        </Button>
      </div>
      <div
        ref={scroller}
        role="group"
        aria-label={t("timeline")}
        // It scrolls, so it has to be reachable with the keyboard.
        tabIndex={0}
        data-ribbon
        // A click after scrolling it is none, see `useFreePlace`.
        data-scrolls
        className="overflow-x-auto rounded-control"
      >
        <div
          ref={track}
          className="relative min-h-36"
          {...free((event) => onNew({ day, minute: halfHour(event) }))}
          onPointerMove={(event) =>
            setHint(
              event.pointerType === "mouse" && !event.buttons && isFree(event.target)
                ? halfHour(event)
                : undefined,
            )
          }
          onPointerLeave={() => setHint(undefined)}
        >
          {hint !== undefined && (
            <Positioned
              unit="parts"
              box={{ top: 0, height: 1, left: (hint - from) / length, width: 30 / length }}
              aria-hidden="true"
              data-hint
              className="pointer-events-none rounded-item bg-surface-hover"
            />
          )}
          <div aria-hidden="true" data-hours className="absolute inset-0">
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
          {pieces.length > 0 && (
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
                      {block?.projectName && <span className="sr-only">, {block.projectName}</span>}
                    </button>
                  </Positioned>
                );
              })}
            </ul>
          )}
          <Positioned
            unit="parts"
            box={{ top: 0, height: 1, left: (minute - from) / length }}
            className="pointer-events-none w-0.5 bg-text"
            data-now
          >
            <span
              className={`absolute top-0 w-12 rounded-chip bg-text text-center text-[0.8125rem] leading-5 font-semibold text-surface ${label}`}
            >
              <span aria-hidden="true">{formatTime(now, { locale, timeZone })}</span>
              <span className="sr-only">
                {t("now", { time: formatTime(now, { locale, timeZone }) })}
              </span>
            </span>
          </Positioned>
        </div>
      </div>
    </section>
  );
}
