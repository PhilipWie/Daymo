"use client";

// The days of a week, three days or one day, over a time axis of 24 hours. Each day is a
// section with its heading and its lists, so that the page reads in order.
import { Repeat } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useLayoutEffect, useRef, type FocusEvent, type PointerEvent } from "react";

import { softClasses } from "@/components/ui/color-dot";
import { formatPlainDate, formatPlainTime, type PlainDate } from "@/lib/format";
import { colorName } from "@/lib/project-colors";

import { calendarAddress } from "./address";
import type { AgendaItem } from "./agenda";
import { BlockCheck } from "./block-check";
import type { NewAt } from "./draft";
import { Entry, itemKey, type OpenEvent } from "./entry";
import { TimeAxis, useFreePlace } from "./free-place";
import { capColumns, layoutDay, type Piece } from "./layout";
import { CalendarLink } from "./navigation";
import { Positioned } from "./positioned";
import { layoutBars, type Bar } from "./rows";
import { eventKey, type EventView } from "./types";
import { useDrag } from "./use-drag";
import { useSwipe } from "./use-swipe";
import { useZoom } from "./use-zoom";
import { useZoomGestures } from "./use-zoom-gestures";
import { hourHeight, hourLabelEvery, minPieceMinutes } from "./zoom";

/** More rows than these above the axis of a week are counted instead. */
const MAX_ROWS = 3;
// Written out, so that Tailwind finds the classes.
const rowClasses = ["row-start-1", "row-start-2", "row-start-3"];

/** A desktop leaves a gap between entries, but not from a target of 24 px. */
const gapFor = (height: number) => (height > 24 ? "md:py-px" : "");

/**
 * The row of each item above the axis: a bar keeps its row on all its days, and
 * the tasks take the free ones.
 */
export function aboveRows(items: AgendaItem[], bars: Bar[]) {
  const rowOf = new Map(bars.map((bar) => [eventKey(bar.event), bar.row]));
  const taken = new Set(items.flatMap((item) => (item.kind === "bar" ? rowOf.get(eventKey(item.event))! : [])));
  let free = 0;
  const placed = items.map((item) => {
    if (item.kind === "bar") return { item, row: rowOf.get(eventKey(item.event))! };
    while (taken.has(free)) free += 1;
    return { item, row: free++ };
  });
  const full = placed.some(({ row }) => row >= MAX_ROWS);
  const shown = full ? placed.filter(({ row }) => row < MAX_ROWS - 1) : placed;
  return { shown, more: placed.length - shown.length };
}

/**
 * The check box of a block, by the columns that share its day. Next to it, at
 * least 24 px have to stay for the button that opens the block, or a tap meant
 * for that would complete the task. On a phone a day has 228 px or more, and a
 * day of a week about 107.
 */
function checkFor(single: boolean, columns: number) {
  if (columns <= (single ? 2 : 1)) return { wide: true, className: "" };
  if (columns <= (single ? 4 : 2)) return { wide: false, className: "" };
  if (single && columns <= 7) return { wide: false, className: "max-md:hidden" };
  // Completing stays possible through the form and the dialog of the task.
  return null;
}

function PieceButton({
  piece,
  item,
  single,
  narrow,
  onOpen,
}: {
  piece: Piece;
  item: AgendaItem;
  /** In the view of one day. */
  single: boolean;
  /** In the view of three days, whose columns are narrow on a phone. */
  narrow: boolean;
  onOpen: OpenEvent;
}) {
  const repeats = useTranslations("Calendar")("repeats");
  const planning = useTranslations("Planning");
  const { event, start, end, column, columns } = piece;
  const length = end - start;
  // By the size on a desktop. A phone has the same or more room.
  const height = (length / 60) * hourHeight(useZoom());
  const line = height <= 52;
  // Room for the time below the title.
  const timed = height >= 46;
  const time = !timed ? "sr-only" : narrow ? "max-md:sr-only" : undefined;
  const { block } = event;
  const box = { top: start, height: length, left: column / columns, width: 1 / columns };
  const { press } = useDrag();
  const dragged = (type: "move" | "resize") =>
    press && !event.pending
      ? (pointer: PointerEvent<HTMLElement>) => press({ type, event }, pointer)
      : undefined;
  // The lower edge, only on the piece with the real end. The keyboard uses the form.
  const handle = !piece.continuesAfter && !event.pending && (
    <span
      aria-hidden="true"
      data-resize
      onPointerDown={dragged("resize")}
      onClick={() => onOpen(event)}
      className="absolute inset-x-0 bottom-0 flex h-3 max-h-1/2 cursor-ns-resize touch-manipulation select-none items-end justify-center opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:h-6 pointer-coarse:opacity-70"
    >
      <span className="mb-0.5 h-1 w-6 rounded-full bg-current" />
    </span>
  );

  if (block) {
    const color = softClasses[colorName(block.projectColor ?? "")];
    const check = checkFor(single, columns);
    return (
      <Positioned as="li" box={box} className={`group px-px ${gapFor(height)}`}>
        <div
          data-drag-box
          className={`relative flex size-full overflow-hidden rounded-item text-sm leading-[18px] ${color} ${event.pending ? "opacity-60" : ""}`}
        >
          {check && (
            <BlockCheck
              block={block}
              wide={check.wide}
              className={`h-11 max-h-full ${check.className} ${narrow ? "max-md:hidden" : ""}`}
            />
          )}
          {/* The lower edge lies over this only, not over the check box. */}
          <div className="relative flex min-w-0 flex-1">
            <button
              type="button"
              data-event={eventKey(event)}
              data-event-id={event.id}
              aria-disabled={event.pending || undefined}
              onPointerDown={dragged("move")}
              onClick={() => {
                if (!event.pending) onOpen(event);
              }}
              className={`select-none [-webkit-touch-callout:none] flex min-w-0 flex-1 cursor-pointer flex-col overflow-hidden pr-1 text-left ${!check ? "pl-1" : narrow ? "max-md:pl-1" : ""} aria-disabled:cursor-default ${line ? "py-0.5" : "py-1.5"}`}
            >
              <span
                className={`font-semibold ${line ? "w-full truncate" : "break-words"} ${block.completed ? "text-muted line-through" : ""}`}
              >
                <span className="sr-only">{planning("plannedTask")}: </span>
                {event.title}
                {block.completed && <span className="sr-only">, {planning("done")}</span>}
              </span>{" "}
              <span className={time}>{item.time}</span>
              {block.projectName && <span className="sr-only">, {block.projectName}</span>}
            </button>
            {handle}
          </div>
        </div>
      </Positioned>
    );
  }
  return (
    <Positioned as="li" box={box} className={`group px-px ${gapFor(height)}`}>
      <button
        type="button"
        data-event={eventKey(event)}
        data-event-id={event.id}
        // Not until the server has it, as with tasks.
        aria-disabled={event.pending || undefined}
        data-drag-box
        onPointerDown={dragged("move")}
        onClick={() => {
          if (!event.pending) onOpen(event);
        }}
        className={`select-none [-webkit-touch-callout:none] aria-disabled:cursor-default aria-disabled:opacity-60 flex size-full cursor-pointer flex-col overflow-hidden rounded-item bg-accent-soft text-left text-sm leading-[18px] text-accent-soft-ink hover:brightness-95 ${line ? "py-0.5" : "py-1.5"} ${columns > 1 ? "px-1" : "px-2"}`}
      >
        <span className={`font-semibold ${line ? "w-full truncate" : "break-words"}`}>
          {event.occurrenceDate && (
            <>
              <Repeat aria-hidden="true" className="mr-1 inline size-3 align-[-1px]" />
              <span className="sr-only">{repeats}: </span>
            </>
          )}
          {event.title}
        </span>{" "}
        <span className={time}>{item.time}</span>
      </button>
      {handle}
    </Positioned>
  );
}

type Props = {
  days: { date: PlainDate; items: AgendaItem[] }[];
  events: EventView[];
  timeZone: string;
  today: PlainDate;
  /** The day of the address. */
  chosen: PlainDate;
  /** The minute of the day that it is now, in the zone of the user. */
  nowMinute: number;
  /** The hour that is at the top when the grid appears. */
  openAt: number;
  onOpen: OpenEvent;
  /** For a click on a free place. */
  onNew: (at: NewAt) => void;
  /** For a swipe on a phone, to the days before (-1) or after (1). */
  onSwipe?: (direction: -1 | 1) => void;
  /** Of one day: on a soft panel without a card, and without the heading of the day. */
  plain?: boolean;
  className?: string;
};

export function TimeGrid({
  days,
  events,
  timeZone,
  today,
  chosen,
  nowMinute,
  openAt,
  onOpen,
  onNew,
  onSwipe,
  plain = false,
  className = "",
}: Props) {
  const free = useFreePlace();
  const { preview } = useDrag();
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const zoom = useZoom();
  useZoomGestures(scroller, zoom);
  const min = minPieceMinutes(zoom);
  const single = days.length === 1;
  const three = days.length === 3;
  // Below `md`, one and three days have no card, and less above the axis.
  const flat = single || three;
  const headHeight = single ? "max-md:h-0" : three ? "max-md:h-10" : "";
  const headTop = single ? "max-md:top-0" : three ? "max-md:top-10" : "";
  // Where the heading and the row below it stick.
  const headClass = plain ? "h-0" : `h-14 ${headHeight}`;
  const belowHead = plain ? "top-0" : `top-14 ${headTop}`;
  // The usual line hardly shows on the panel.
  const line = plain ? "border-text/10" : "border-border";
  const dates = days.map(({ date }) => date);
  const bars = layoutBars(events, dates, timeZone);
  // Sideways, a week that does not fit starts at this day.
  const startDay = dates.includes(today) ? today : chosen;
  // A day shows all columns, and scrolls sideways if they would get too narrow.
  const dayColumns = single
    ? Math.max(1, ...layoutDay(events, dates[0]!, timeZone, min).map(({ columns }) => columns))
    : 1;
  // Only when it appears: later the user scrolls.
  const opening = useRef(openAt);

  useLayoutEffect(() => {
    const element = scroller.current!;
    const scroll = () => {
      // Hidden at this width, so it cannot scroll yet.
      if (!element.clientHeight) return false;
      const hour = element.querySelector<HTMLElement>("[data-hour]")!.offsetHeight;
      element.scrollTop = opening.current * hour;
      const start = element.querySelector<HTMLElement>("[data-start]");
      const corner = element.querySelector<HTMLElement>("[data-corner]")!;
      if (start) element.scrollLeft = start.offsetLeft - corner.offsetWidth;
      return true;
    };
    if (scroll() || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (scroll()) observer.disconnect();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const grid = scroller.current!.firstElementChild as HTMLElement;
    // The hour column, and 26 px for each, of which 24 are the target.
    if (single) grid.style.setProperty("min-width", `calc(3.25rem + ${dayColumns * 1.625}rem)`);
  }, [single, dayColumns]);
  // After the width above, which says whether it scrolls sideways.
  useSwipe(scroller, onSwipe);

  // How much the headings and the row below them cover, for scrolling to what
  // gets the focus. The row is as high as its items.
  useLayoutEffect(() => {
    const element = scroller.current!;
    const heading = element.querySelector("h2")!;
    const above = element.querySelector<HTMLElement>("[data-above]")!;
    const measure = () =>
      element.style.setProperty("--covered", `${heading.offsetHeight + above.offsetHeight}px`);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(above);
    return () => observer.disconnect();
  }, []);

  /** A browser does not scroll to what is inside the area but covered. */
  function reveal({ target, currentTarget }: FocusEvent<HTMLElement>) {
    // Not for a click, whose target would move away under the pointer.
    if (target === currentTarget || !target.matches(":focus-visible")) return;
    const box = target.getBoundingClientRect();
    // The row above the axis of a day scrolls by itself. The browser does not do
    // it, because of the margin that keeps the axis where it is.
    const above = target.closest("[data-above]");
    if (above) {
      const row = above.getBoundingClientRect();
      if (box.top < row.top) above.scrollTop -= row.top - box.top;
      else if (box.bottom > row.bottom) above.scrollTop += box.bottom - row.bottom;
    }
    const area = currentTarget.getBoundingClientRect();
    const corner = currentTarget.querySelector<HTMLElement>("[data-corner]")!;
    const covered = parseFloat(currentTarget.style.getPropertyValue("--covered")) || 0;
    const below = target.closest("[data-axis]") && box.top < area.top + covered;
    if (below || box.left < area.left + corner.offsetWidth) {
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  return (
    <div
      ref={scroller}
      onFocus={reveal}
      role="group"
      aria-label={t("gridLabel")}
      // It scrolls, so it has to be reachable with the keyboard.
      tabIndex={0}
      data-scrolls
      // A plain one is beside a list, which the wheel has to reach.
      data-keeps-wheel={plain ? undefined : true}
      data-zoom={zoom}
      // One finger scrolls, two zoom the hours and not the page. The zoom keeps
      // the place itself. Where a swipe changes the days, the browser must not take
      // the movement to the side.
      data-flat-grid={flat || undefined}
      // Without a card, in the colour of the page, from `md` up.
      data-open-grid={!plain || undefined}
      className={`relative touch-pan-x touch-pan-y max-md:data-swipes:[touch-action:pan-y] [overflow-anchor:none] scroll-pt-(--covered) scroll-pl-13 overflow-auto overscroll-x-contain bg-(--grid-background,var(--surface)) pr-2 pb-4 ${
        plain
          ? // The ring keeps the edge of an entry visible, as some are nearly the colour of the panel.
            "rounded-card [--grid-background:var(--control-soft)] [&_:is([data-drag-box],[data-above]_button)]:ring-1 [&_:is([data-drag-box],[data-above]_button)]:ring-current/20 [&_:is([data-drag-box],[data-above]_button)]:ring-inset"
          : // What a message covers can be scrolled out from under it.
            "rounded-panel shadow-card md:rounded-none md:pb-[calc(1rem+var(--message-space))] md:scroll-pb-(--message-space) md:shadow-none"
      } ${
        flat ? "max-md:-mx-4 max-md:rounded-none max-md:border-t max-md:border-border max-md:shadow-none" : ""
      } ${className}`}
    >
      <div
        className={`grid grid-rows-[auto_auto_auto] ${
          single
            ? "grid-cols-[3.25rem_minmax(0,1fr)]"
            : three
              ? "grid-cols-[3.25rem_repeat(3,minmax(0,1fr))]"
              : "min-w-[50rem] grid-cols-[3.25rem_repeat(7,minmax(0,1fr))]"
        }`}
      >
        <div aria-hidden="true" className="col-start-1 row-span-3 row-start-1 grid grid-rows-subgrid">
          <div
            data-corner
            className={`sticky top-0 left-0 z-30 bg-(--grid-background,var(--surface)) ${headClass}`}
          />
          <div
            className={`sticky left-0 z-30 border-b ${line} bg-(--grid-background,var(--surface)) ${belowHead} ${single ? "max-md:border-b-0" : ""}`}
          />
          <div className="sticky left-0 z-10 mt-2 bg-(--grid-background,var(--surface))">
            {Array.from({ length: 24 }, (_, hour) => (
              <div key={hour} data-hour className="relative h-(--hour)">
                {hour % hourLabelEvery(zoom) === 0 && (
                  <time className="absolute -top-2 right-2 text-[0.8125rem] leading-4 text-muted">
                    {formatPlainTime(`${String(hour).padStart(2, "0")}:00`, { locale })}
                  </time>
                )}
              </div>
            ))}
          </div>
        </div>
        {days.map(({ date, items }) => {
          const current = date === today;
          const timed = items.filter((item) => item.kind === "timed");
          const above = items.filter((item) => item.kind !== "timed");
          const { shown, more } = single
            ? { shown: above.map((item) => ({ item, row: -1 })), more: 0 }
            : aboveRows(above, bars);
          const all = layoutDay(events, date, timeZone, min);
          const { shown: fitting, rest } = single ? { shown: all, rest: [] } : capColumns(all);
          const pieces = new Map(fitting.map((piece) => [eventKey(piece.event), piece]));
          const long = formatPlainDate(date, {
            locale,
            options: { weekday: "long", day: "numeric", month: "long" },
          });
          const heading = `day-${date}-${single ? "one" : "week"}`;
          const over = preview?.type === "days" && preview.days.includes(date);
          const part = preview?.type === "axis" && preview.parts.find((each) => each.day === date);
          return (
            <section
              key={date}
              aria-labelledby={heading}
              data-start={(!single && date === startDay) || undefined}
              className="row-span-3 row-start-1 grid min-w-0 grid-rows-subgrid"
            >
              <h2
                id={heading}
                // One day is seen in the strip above it, so it is only read out.
                className={`sticky top-0 z-20 flex items-center bg-(--grid-background,var(--surface)) text-[0.9375rem] text-muted ${headClass} ${
                  plain
                    ? "overflow-hidden"
                    : `gap-2 px-2 md:px-1 ${single ? "" : "md:justify-center"}`
                } ${
                  single ? "max-md:overflow-hidden max-md:p-0" : three ? "max-md:justify-center max-md:gap-1 max-md:px-0" : ""
                }`}
              >
                <span className="sr-only">{current ? `${long}, ${t("today")}` : long}</span>
                {!plain && (
                  // From `md` up in one piece, which marks today.
                  <span
                    className={`contents md:flex md:items-baseline md:justify-center md:gap-2 md:rounded-card md:py-2 ${
                      single ? "md:px-4" : "md:w-full"
                    } ${current ? "md:bg-accent-soft md:font-semibold md:text-accent-soft-ink" : ""}`}
                  >
                    <span
                      aria-hidden="true"
                      className={single ? "max-md:hidden" : three ? "max-md:font-bold max-md:text-text" : ""}
                    >
                      {formatPlainDate(date, { locale, options: { weekday: "short" } })}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`grid h-9 min-w-10 place-items-center rounded-control font-display text-[1.375rem] font-semibold md:h-auto md:min-w-0 ${
                        current ? "bg-accent text-on-accent md:bg-transparent md:text-accent-soft-ink" : "text-text"
                      } ${
                        single
                          ? "max-md:hidden"
                          : three
                            ? `max-md:h-auto max-md:min-w-0 max-md:font-sans max-md:text-[0.9375rem] max-md:font-bold ${
                                // A line, which does not depend on colour.
                                current
                                  ? "max-md:rounded-none max-md:border-b-[3px] max-md:border-current max-md:bg-transparent max-md:text-accent-soft-ink"
                                  : ""
                              }`
                            : ""
                      }`}
                    >
                      {Number(date.slice(8))}
                    </span>
                  </span>
                )}
              </h2>
              <div
                data-above
                data-drop-day={date}
                data-drop-over={over || undefined}
                {...free(() => onNew({ day: date }))}
                // They stick, so there is nothing to scroll to from above.
                className={`sticky z-20 min-h-12 min-w-0 border-b ${line} bg-(--grid-background,var(--surface)) px-px pb-1 [&_:is(a,button)]:scroll-mt-[calc(var(--covered)*-1)] ${belowHead} ${
                  flat ? "max-md:min-h-7" : ""
                } ${single ? "max-h-40 overflow-y-auto max-md:border-b-0 max-md:in-data-swipes:[touch-action:pan-y]" : ""}`}
              >
                {over && preview.days[0] === date && (
                  <p aria-hidden="true" data-preview className="truncate text-sm font-semibold">
                    {preview.text}
                  </p>
                )}
                {shown.length + more > 0 && (
                  <ul
                    aria-label={t("allDayList")}
                    className={
                      single ? "flex flex-col gap-0.5" : "grid auto-rows-[2.75rem] gap-0.5 md:auto-rows-[1.75rem]"
                    }
                  >
                    {shown.map(({ item, row }) => (
                      <li key={itemKey(item)} className={`min-w-0 ${rowClasses[row] ?? ""}`}>
                        <Entry item={item} onOpen={onOpen} />
                      </li>
                    ))}
                    {more > 0 && (
                      <li className={rowClasses[MAX_ROWS - 1]}>
                        <CalendarLink
                          href={calendarAddress({ view: "day", date })}
                          className="flex min-h-11 items-center rounded-chip px-2 text-sm font-semibold underline md:min-h-7"
                        >
                          <span aria-hidden="true">{t("more", { count: more })}</span>
                          <span className="sr-only">{t("moreLabel", { count: more, day: long })}</span>
                        </CalendarLink>
                      </li>
                    )}
                  </ul>
                )}
              </div>
              <TimeAxis
                // A plain grid is today alone, which needs no tint to say so.
                className={`relative mt-2 rounded-control ${current && !plain ? "bg-surface-active" : ""} ${
                  flat ? "max-md:rounded-none max-md:bg-transparent" : ""
                } ${three ? "max-md:border-l max-md:border-border" : ""} ${
                  // Without a card, lines part the days.
                  plain ? "" : "md:rounded-none md:border-l md:border-border md:bg-transparent"
                }`}
                onPick={(minute) => onNew({ day: date, minute })}
                day={date}
              >
                {Array.from({ length: 24 }, (_, hour) => (
                  <div key={hour} aria-hidden="true" className={`h-(--hour) border-t ${line}`} />
                ))}
                {timed.length > 0 && (
                  <ul aria-label={t("timedList")} className="absolute inset-0">
                    {timed.map((item) => {
                      const piece = item.kind === "timed" ? pieces.get(eventKey(item.event)) : undefined;
                      return (
                        piece && (
                          <PieceButton
                            key={eventKey(piece.event)}
                            piece={piece}
                            item={item}
                            single={single}
                            narrow={three}
                            onOpen={onOpen}
                          />
                        )
                      );
                    })}
                    {rest.map(({ start, end, column, columns, count }) => (
                      <Positioned
                        as="li"
                        key={`more-${start}`}
                        box={{ top: start, height: end - start, left: column / columns, width: 1 / columns }}
                        className={`px-px ${gapFor(((end - start) / 60) * hourHeight(zoom))}`}
                      >
                        <CalendarLink
                          href={calendarAddress({ view: "day", date })}
                          className="flex size-full justify-center rounded-item bg-control py-0.5 text-sm font-semibold text-text-strong underline hover:brightness-95"
                        >
                          <span aria-hidden="true">{t("more", { count })}</span>
                          <span className="sr-only">{t("moreLabel", { count, day: long })}</span>
                        </CalendarLink>
                      </Positioned>
                    ))}
                  </ul>
                )}
                {part && (
                  <Positioned
                    box={{ top: part.top, height: part.height }}
                    aria-hidden="true"
                    data-preview
                    className="pointer-events-none inset-x-0 z-10 overflow-hidden rounded-item border-2 border-dashed border-accent-ink bg-surface/80 px-1 text-sm font-semibold"
                  >
                    {preview.text}
                  </Positioned>
                )}
                {current && (
                  <Positioned
                    box={{ top: nowMinute }}
                    aria-hidden="true"
                    data-now
                    className="pointer-events-none inset-x-0 z-10 h-0.5 bg-text"
                  >
                    <span className="absolute -top-[5px] -left-px size-3 rounded-full bg-text" />
                  </Positioned>
                )}
              </TimeAxis>
            </section>
          );
        })}
      </div>
    </div>
  );
}
