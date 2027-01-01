"use client";

// Planning, moving and resizing by dragging. Where things land is calculated in
// `drag-math.ts`, the pointer is followed by `@/lib/pointer-drag`, and saving
// goes the same way as from the forms, which stay the way without dragging.
import { useLocale, useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { usePlanning } from "@/features/planning/planning-provider";
import { useTasks } from "@/features/tasks/tasks-provider";
import { maxBlockMinutes, suggestedBlockMinutes } from "@/lib/block-length";
import { instantOf } from "@/lib/due-date";
import { eventTimeText } from "@/lib/event-time";
import { formatPlainTime, formatTime, type PlainDate } from "@/lib/format";
import type { Locale } from "@/lib/locale";
import { edgeStep, prepareTouchDrag, startPointerDrag, type Point } from "@/lib/pointer-drag";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { maxEstimateMinutes } from "@/lib/task-input";
import { localTimeAt } from "@/lib/time-zone";

import { dueEvent, taskOfDue } from "./blocks";
import { useCalendarContext } from "./calendar-provider";
import { checkDraft, draftOf, isChanged, viewOf, type EventDraft } from "./draft";
import {
  axisMinute,
  carried,
  draftTimes,
  instantAt,
  markedRange,
  movedStart,
  plannedStart,
  resized,
  sentStart,
  shiftDays,
  shifted,
  stepMinutes,
  wallOf,
  withLength,
  type Times,
} from "./drag-math";
import { dayMinutes } from "./layout";
import { eventDays } from "./rows";
import {
  eventKey,
  type CalendarSnapshot,
  type DueTaskView,
  type EventView,
  type TimedEventView,
} from "./types";
import { isFree } from "./free-place";
import { useZoom } from "./use-zoom";
import { minPieceMinutes } from "./zoom";

type Task = NonNullable<CalendarSnapshot["unplanned"]>["tasks"][number];

export type DragSource =
  /** A timed event or block on the time axis: all of it, or its lower edge. */
  | { type: "move" | "resize"; event: TimedEventView }
  /** By whole days: in the month and in the row above the axis. */
  | { type: "days"; event: EventView }
  | { type: "plan"; task: Task };

export type DragPreview =
  | { type: "axis"; text: string; parts: { day: PlainDate; top: number; height: number }[] }
  | { type: "days"; text: string; days: PlainDate[] };

type Drag = {
  press?: (source: DragSource, event: PointerEvent<HTMLElement>) => void;
  /** On the free axis of `day`: dragging marks the time of a new entry. */
  mark?: (day: PlainDate, event: PointerEvent<HTMLElement>) => void;
  preview: DragPreview | null;
};

export const DragContext = createContext<Drag>({ preview: null });
export const useDrag = () => useContext(DragContext);

export type DropQuestion = {
  /** The place among all dialogs, see `useDialogTurn`. */
  rank: number;
  title: string;
  when: string;
  one: () => void;
  series: () => void;
};

type Spot = { day: PlainDate; minute: number; days: PlainDate[] };

/** Where the content of a scrolling grid is seen, without its sticky parts. */
function visibleArea(grid: HTMLElement) {
  const area = grid.getBoundingClientRect();
  const corner = grid.querySelector<HTMLElement>("[data-corner]")?.offsetWidth ?? 0;
  const covered = parseFloat(grid.style.getPropertyValue("--covered")) || 0;
  return { left: area.left + corner, right: area.right, top: area.top + covered, bottom: area.bottom };
}

const inside = (box: { left: number; right: number; top: number; bottom: number }, { x, y }: Point) =>
  x >= box.left && x < box.right && y >= box.top && y <= box.bottom;

/**
 * Something lies over `area` at this point, such as the navigation or a dialog.
 * The preview lets the pointer through or is part of the area.
 */
function covered(area: Element, { x, y }: Point) {
  // jsdom has no `elementFromPoint`.
  const top = document.elementFromPoint?.(x, y);
  return !!top && !area.contains(top);
}

/** The day and minute under the pointer on a time axis. */
function onAxis(point: Point): Spot | null {
  for (const axis of document.querySelectorAll<HTMLElement>("[data-axis][data-day]")) {
    const box = axis.getBoundingClientRect();
    const grid = axis.closest<HTMLElement>("[data-scrolls]");
    if (!grid || !inside(box, point) || !inside(visibleArea(grid), point)) continue;
    if (covered(grid, point)) continue;
    const days = [...grid.querySelectorAll<HTMLElement>("[data-axis][data-day]")].map(
      (each) => each.dataset.day!,
    );
    return { day: axis.dataset.day!, minute: axisMinute(point.y, box.top, box.height), days };
  }
  return null;
}

/** The day under the pointer in the month or the row above the axis. */
function onDay(point: Point): PlainDate | null {
  for (const cell of document.querySelectorAll<HTMLElement>("[data-drop-day]")) {
    if (!inside(cell.getBoundingClientRect(), point)) continue;
    const grid = cell.closest<HTMLElement>("[data-scrolls]");
    if (grid && point.x < visibleArea(grid).left) continue;
    // The cells have round corners, where the one around them is hit.
    if (covered(grid ?? cell.parentElement!, point)) continue;
    return cell.dataset.dropDay!;
  }
  return null;
}

/**
 * Scrolls the grid, and else the page, towards an edge that the pointer is near.
 * Not at once for an edge that it started at, unless it moves towards it.
 */
function edgeScroller(upAndDown: boolean) {
  /** The pointer was away from the edges, across or down. */
  const free = { x: false, y: false };
  return (point: Point, start: Point): boolean => {
    const allowed = (axis: "x" | "y", step: number) => {
      if (!step) {
        free[axis] = true;
        return 0;
      }
      return free[axis] || Math.sign(point[axis] - start[axis]) === Math.sign(step) ? step : 0;
    };
    for (const grid of document.querySelectorAll<HTMLElement>("[data-scrolls]")) {
      if (!inside(grid.getBoundingClientRect(), point)) continue;
      const area = visibleArea(grid);
      const left = allowed("x", edgeStep(point.x, area.left, area.right));
      const top = upAndDown ? allowed("y", edgeStep(point.y, area.top, area.bottom)) : 0;
      const { scrollLeft, scrollTop } = grid;
      if (left || top) grid.scrollBy?.(left, top);
      if (grid.scrollLeft !== scrollLeft || grid.scrollTop !== scrollTop) return true;
    }
    const step = edgeStep(point.y, 0, window.innerHeight);
    if (!step || Math.sign(point.y - start.y) !== Math.sign(step)) return false;
    const before = window.scrollY;
    window.scrollBy(0, step);
    return window.scrollY !== before;
  };
}

/** Focuses the first of these that takes it, if the focus was lost meanwhile. */
function focusAgain(selector: string) {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active.tagName !== "MAIN") return;
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      element.focus({ preventScroll: true });
      if (document.activeElement === element) return;
    }
  });
}

/** What a release does, and how it looks before. */
type Proposal = { preview: DragPreview; commit: (refocus: () => void) => void } | null;

export function useCalendarDrag(snapshot: CalendarSnapshot) {
  const t = useTranslations("Calendar");
  const planned = useTranslations("Planning");
  const locale = useLocale() as Locale;
  const planning = usePlanning();
  const tasks = useTasks();
  const { stamp, quiet } = useChanges();
  const { events: editing } = useCalendarContext();
  const zoom = useZoom();
  const [preview, setPreview] = useState<DragPreview | null>(null);
  // What was marked stays behind the form that it opened.
  const [marked, setMarked] = useState<DragPreview | null>(null);
  if (marked && !editing.editor) setMarked(null);
  const [question, setQuestion] = useState<DropQuestion | null>(null);
  const running = useRef<(() => void) | null>(null);
  const { timeZone } = snapshot;

  useEffect(() => {
    const remove = prepareTouchDrag();
    return () => {
      running.current?.();
      remove();
    };
  }, []);

  const settings = { locale, timeZone };
  const range = ({ startsAt, endsAt }: Times) =>
    `${formatTime(startsAt, settings)} – ${formatTime(endsAt, settings)}`;
  const when = (event: EventView) =>
    eventTimeText(
      event.allDay
        ? event
        : { allDay: false, startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) },
      settings,
    );

  /** Saves a due task as it was dropped, through the queue of the tasks. */
  function reschedule(
    due: DueTaskView,
    values: Partial<Pick<DueTaskView, "dueDate" | "dueTime" | "estimateMinutes">>,
    type: "move" | "resize",
  ) {
    const next = { ...due, ...values };
    const same =
      next.dueDate === due.dueDate &&
      next.dueTime === due.dueTime &&
      next.estimateMinutes === due.estimateMinutes;
    if (same) return;
    const key = type === "resize" ? "resized" : "moved";
    const text = t(`notice.${key}`, { title: due.title, when: when(dueEvent(next, timeZone)) });
    tasks.reschedule(taskOfDue(due), values, text);
  }

  /** Saves an event, block or due task as it was dropped. `draft` has its new times. */
  function dropped(
    event: EventView,
    draft: EventDraft,
    type: "move" | "resize" | "days",
    refocus: () => void,
  ) {
    const before = draftOf(event, timeZone);
    if (!isChanged(before, draft)) return;
    const { due } = event;
    if (due) {
      if (type === "resize") {
        const at = (date: string, time: string) => instantOf(date, time, timeZone).getTime();
        const length = at(draft.endDate, draft.endTime) - at(draft.startDate, draft.startTime);
        const minutes = Math.min(Math.max(Math.round(length / 60_000), 1), maxEstimateMinutes);
        return reschedule(due, { estimateMinutes: minutes }, type);
      }
      // By days it keeps its time, also one that the clock skips on that day.
      const dueTime = draft.allDay ? null : type === "days" ? due.dueTime : draft.startTime;
      return reschedule(due, { dueDate: draft.startDate, dueTime }, "move");
    }
    // As the server will have it, to say and show it.
    let next = viewOf(
      draft.allDay
        ? { startDate: draft.startDate, endDate: draft.endDate }
        : {
            start: `${draft.startDate}T${draft.startTime}`,
            end: `${draft.endDate}T${draft.endTime}`,
            timeZone: draft.timeZone,
          },
      event,
      event.id,
      timeZone,
    );
    const key = type === "resize" ? "resized" : "moved";
    const { title, block } = event;
    if (block && !event.allDay && !next.allDay) {
      let { startsAt, endsAt } = next;
      // A moved block keeps its elapsed length on the server, whatever the
      // clock says in between.
      if (type !== "resize") {
        const from = instantOf(draft.startDate, draft.startTime, draft.timeZone);
        const elapsed = Date.parse(event.endsAt) - Date.parse(event.startsAt);
        startsAt = from.toISOString();
        endsAt = new Date(from.getTime() + elapsed).toISOString();
        next = { ...next, startsAt, endsAt };
      }
      const length = Date.parse(endsAt) - Date.parse(startsAt);
      const start = localTimeAt(new Date(startsAt), timeZone);
      return planning.drop({
        block,
        task: { id: block.taskId, title },
        startsAt,
        endsAt,
        input: type === "resize" ? { minutes: Math.round(length / 60_000) } : { start, timeZone },
        text: planned(`notice.${key}`, { title, when: when(next) }),
        after: refocus,
      });
    }
    const text = t(`notice.${key}`, { title, when: when(next) });
    const date = event.occurrenceDate;
    if (!date) return editing.move(event, draft, null, text, refocus);

    const series = snapshot.series[event.id]!;
    // An older message must not cover the question.
    quiet();
    setQuestion({
      rank: -stamp(),
      title,
      when: when(next),
      one: () => {
        editing.move(event, draft, date, text, refocus);
        refocus();
      },
      series: () => {
        const from = draftOf(series, timeZone);
        const changed = carried(before, draft, from, type === "resize");
        if (!changed) return editing.openChanged(series, from, event);
        // A clock change on the day of the occurrence shifts what it shows.
        const beside =
          !changed.allDay &&
          (type === "resize"
            ? changed.endTime !== draft.endTime
            : changed.startTime !== draft.startTime);
        const invalid = Object.keys(checkDraft(changed, series, timeZone)).length > 0;
        // The user checks it first: an occurrence with its own values may not
        // stand for the series, and another day can change what the rule means.
        // Also if nothing is left to save, which must not pass unsaid, and if it
        // is not valid, which the form explains.
        if (
          event.changed ||
          invalid ||
          beside ||
          changed.startDate !== from.startDate ||
          !isChanged(from, changed)
        ) {
          return editing.openChanged(series, changed, event);
        }
        const said = t(type === "resize" ? "notice.seriesResized" : "notice.seriesMoved", { title });
        editing.move(series, changed, null, said, refocus);
        refocus();
      },
    });
  }

  function timed(source: { type: "move" | "resize"; event: TimedEventView }, grab: Spot, to: Spot): Proposal {
    const { type, event } = source;
    const first = to.days[0]!;
    const wall = (spot: Spot) => daysBetween(first, spot.day) * dayMinutes + spot.minute;
    const by = wall(to) - wall(grab);
    const present = { startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) };
    const draft = draftOf(event, timeZone);
    // Blocks and due tasks are in the zone of the user and keep their length.
    const own = !!event.block || !!event.due;
    const zone = own ? timeZone : draft.timeZone;
    const edge = wallOf(type === "move" ? present.startsAt : present.endsAt, first, timeZone);
    const next = type === "move" ? movedStart(edge, by, to.days.length) : shifted(edge, by);
    let times: Times = present;
    if (next !== edge && type === "move") {
      const length = present.endsAt.getTime() - present.startsAt.getTime();
      const startsAt = sentStart(instantAt(next, first, timeZone), present.startsAt, zone);
      times = own
        ? { startsAt, endsAt: new Date(startsAt.getTime() + length) }
        : withLength(startsAt, length, zone);
    } else if (next !== edge) {
      const max = event.block ? maxBlockMinutes : event.due ? maxEstimateMinutes : undefined;
      times = resized(present, next, first, timeZone, zone, max);
    }
    // A due task that was cut at midnight gets its whole length elsewhere.
    const { due } = event;
    const shown =
      due && type === "move" && times !== present ? dueTimes(due, times.startsAt) : times;
    return {
      preview: axisPreview(shown, to.days),
      commit: (refocus) => {
        if (times === present) return;
        dropped(event, { ...draft, ...draftTimes(times, draft.timeZone) }, type, refocus);
      },
    };
  }

  /** How a due task is drawn that starts then. */
  function dueTimes(due: DueTaskView, startsAt: Date): Times {
    const local = localTimeAt(startsAt, timeZone);
    const at = { ...due, dueDate: local.slice(0, 10), dueTime: local.slice(11) };
    const shown = dueEvent(at, timeZone) as TimedEventView;
    return { startsAt: new Date(shown.startsAt), endsAt: new Date(shown.endsAt) };
  }

  function axisPreview(times: Times, days: PlainDate[]): DragPreview {
    let start = wallOf(times.startsAt, days[0]!, timeZone);
    let end = wallOf(times.endsAt, days[0]!, timeZone);
    const min = minPieceMinutes(zoom);
    // A clock change can leave no height, or less.
    if (end <= start) {
      const day = Math.floor(start / dayMinutes);
      start = Math.min(start, (day + 1) * dayMinutes - min);
      end = start + min;
    }
    const parts = days.flatMap((day, index) => {
      const top = Math.max(start - index * dayMinutes, 0);
      const height = Math.min(end - index * dayMinutes, dayMinutes) - top;
      // As high as a piece is drawn at least.
      return height > 0
        ? { day, top: Math.min(top, dayMinutes - min), height: Math.max(height, min) }
        : [];
    });
    return { type: "axis", text: range(times), parts };
  }

  function plan(task: Task, to: Spot): Proposal {
    const first = to.days[0]!;
    const wall = daysBetween(first, to.day) * dayMinutes + to.minute;
    const startsAt = instantAt(plannedStart(wall, to.days.length), first, timeZone);
    const minutes = suggestedBlockMinutes(task.estimateMinutes);
    const times = { startsAt, endsAt: new Date(startsAt.getTime() + minutes * 60_000) };
    return {
      preview: axisPreview(times, to.days),
      commit: () => {
        const { id, title } = task;
        const focused = !!document.activeElement?.matches(`[data-unplanned="${id}"]`);
        const after = () => {
          if (focused) focusAgain("[data-unplanned-heading]");
        };
        planning.drop({
          task: { id, title },
          startsAt: times.startsAt.toISOString(),
          endsAt: times.endsAt.toISOString(),
          input: { start: localTimeAt(startsAt, timeZone), minutes, timeZone },
          text: planned("notice.planned", { title }),
          after,
        });
        after();
      },
    };
  }

  /** A due task without a time gets one on the axis. */
  function timeDue(due: DueTaskView, to: Spot): Proposal {
    const first = to.days[0]!;
    const wall = daysBetween(first, to.day) * dayMinutes + to.minute;
    const startsAt = instantAt(plannedStart(wall, to.days.length), first, timeZone);
    const local = localTimeAt(startsAt, timeZone);
    return {
      preview: axisPreview(dueTimes(due, startsAt), to.days),
      commit: () =>
        reschedule(due, { dueDate: local.slice(0, 10), dueTime: local.slice(11) }, "move"),
    };
  }

  /** A due task that is dragged off the axis loses its time. */
  function untimeDue(due: DueTaskView, day: PlainDate): Proposal {
    return {
      preview: {
        type: "days",
        days: [day],
        text: eventTimeText({ allDay: true, startDate: day, endDate: day }, settings),
      },
      commit: () => reschedule(due, { dueDate: day, dueTime: null }, "move"),
    };
  }

  function byDays(event: EventView, grabbed: PlainDate, to: PlainDate): Proposal {
    const days = daysBetween(grabbed, to);
    const { first, last } = eventDays(event, timeZone);
    const from = addDays(first, days)!;
    const length = daysBetween(first, last);
    const landing = Array.from({ length: length + 1 }, (_, index) => addDays(from, index)!);
    const draft = draftOf(event, timeZone);
    const present = event.allDay
      ? undefined
      : { startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) };
    const next = shiftDays(draft, days, present, !!event.block || !!event.due);
    return {
      preview: {
        type: "days",
        days: landing,
        text: eventTimeText(
          { allDay: true, startDate: from, endDate: landing.at(-1)! },
          settings,
        ),
      },
      commit: (refocus) => {
        if (days !== 0) dropped(event, next, "days", refocus);
      },
    };
  }

  function press(source: DragSource, event: PointerEvent<HTMLElement>) {
    const element = event.currentTarget;
    const series = "event" in source && source.event.occurrenceDate;
    // Without its series, a change would hit all occurrences.
    if (series && !snapshot.series[source.event.id]) return;
    const box = element.closest<HTMLElement>("[data-drag-box]") ?? element;
    const grabbed = element.closest<HTMLElement>("[data-drop-day]")?.dataset;
    const grabbedDay = grabbed?.dropDay;
    let grab: Spot | null = null;
    let proposal: Proposal = null;
    let focused = false;
    const show = (next: Proposal) => {
      proposal = next;
      const preview = next?.preview ?? null;
      setPreview((before) =>
        JSON.stringify(before) === JSON.stringify(preview) ? before : preview,
      );
    };
    const cancel = startPointerDrag(event, {
      element,
      longPress: true,
      // A due task can go from the row above to the axis.
      scroll: edgeScroller(source.type !== "days" || !!source.event.due),
      onStart: (start) => {
        focused = box.contains(document.activeElement);
        box.setAttribute("data-lifted", "");
        document.documentElement.setAttribute("data-dragging-entry", "");
        if (source.type === "move" || source.type === "resize") grab = onAxis(start);
      },
      onMove: (point) => {
        if (source.type === "days") {
          const { due } = source.event;
          const spot = due && onAxis(point);
          if (spot) return show(timeDue(due, spot));
          const to = onDay(point);
          return show(to && grabbedDay ? byDays(source.event, grabbedDay, to) : null);
        }
        const to = onAxis(point);
        if (!to) {
          const due = source.type === "move" ? source.event.due : undefined;
          const day = due && onDay(point);
          return show(day ? untimeDue(due, day) : null);
        }
        if (source.type === "plan") return show(plan(source.task, to));
        show(grab && timed(source, grab, to));
      },
      onEnd: (drop) => {
        running.current = null;
        box.removeAttribute("data-lifted");
        document.documentElement.removeAttribute("data-dragging-entry");
        setPreview(null);
        if (!drop || !proposal) return;
        const key = "event" in source ? eventKey(source.event) : "";
        const refocus = () => {
          if (focused && key) focusAgain(`[data-event="${key}"]`);
        };
        proposal.commit(refocus);
        // At once, as it may stand in another day now.
        refocus();
      },
    });
    if (cancel) running.current = cancel;
  }

  function mark(day: PlainDate, event: PointerEvent<HTMLElement>) {
    const element = event.currentTarget;
    if (!isFree(event.target)) return;
    const minuteAt = ({ y }: Point) => {
      const box = element.getBoundingClientRect();
      return axisMinute(y, box.top, box.height);
    };
    // Times of the clock, which are what is saved, also on days with a change.
    const clock = (minute: number) => {
      const pad = (value: number) => String(value).padStart(2, "0");
      const time = `${pad(Math.floor(minute / 60) % 24)}:${pad(minute % 60)}`;
      return formatPlainTime(time, { locale });
    };
    let anchor = 0;
    let range = { start: 0, end: 0 };
    let shown: DragPreview | null = null;
    const move = (point: Point) => {
      range = markedRange(anchor, minuteAt(point));
      const { start, end } = range;
      const text = `${clock(start)} – ${clock(end)}`;
      shown = { type: "axis", text, parts: [{ day, top: start, height: end - start }] };
      setPreview(shown);
    };
    const cancel = startPointerDrag(event, {
      element,
      longPress: true,
      scroll: edgeScroller(true),
      onStart: (start) => {
        const step = Math.floor(minuteAt(start) / stepMinutes) * stepMinutes;
        anchor = Math.min(step, dayMinutes - stepMinutes);
        document.documentElement.setAttribute("data-dragging-entry", "");
        move(start);
      },
      onMove: move,
      onEnd: (drop) => {
        running.current = null;
        document.documentElement.removeAttribute("data-dragging-entry");
        setPreview(null);
        if (!drop) return;
        setMarked(shown);
        editing.openNew({ day, minute: range.start, minutes: range.end - range.start });
      },
    });
    if (cancel) running.current = cancel;
  }

  const kept = editing.editor && !editing.editor.base ? marked : null;

  return {
    drag: { press, mark, preview: preview ?? kept },
    question,
    closeQuestion: () => setQuestion(null),
  };
}
