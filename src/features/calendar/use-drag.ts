"use client";

// Giving a task a time, moving and resizing it by dragging. Where things land is
// calculated in `drag-math.ts`, the pointer is followed by `@/lib/pointer-drag`,
// and saving goes the same way as from the form, which stays the way without
// dragging. A date of a series moves alone.
import { useLocale, useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";

import { useTasks } from "@/features/tasks/tasks-provider";
import type { TaskView } from "@/features/tasks/types";
import { eventTimeText } from "@/lib/event-time";
import { formatPlainTime, formatTime, type PlainDate } from "@/lib/format";
import type { Locale } from "@/lib/locale";
import { edgeStep, prepareTouchDrag, startPointerDrag, type Point } from "@/lib/pointer-drag";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { maxEstimateMinutes } from "@/lib/task-input";
import { localTimeAt } from "@/lib/time-zone";

import {
  axisMinute,
  instantAt,
  markedRange,
  movedStart,
  plannedStart,
  shifted,
  stepMinutes,
  wallOf,
} from "./drag-math";
import { taskOf, taskOfUnplanned } from "./entry-actions";
import { dayMinutes } from "./layout";
import { newTaskAt } from "./opening";
import { entryDays } from "./rows";
import {
  defaultMinutes,
  entryKey,
  entryOf,
  type CalendarSnapshot,
  type EntryView,
  type TaskEntry,
  type TimedEntry,
  type UnplannedTask,
} from "./types";
import { isFree } from "./free-place";
import { useZoom } from "./use-zoom";
import { minPieceMinutes } from "./zoom";

export type DragSource =
  /** A timed entry on the time axis: all of it, or its lower edge. */
  | { type: "move" | "resize"; event: TimedEntry }
  /** By whole days: in the month and in the row above the axis. */
  | { type: "days"; event: EntryView }
  | { type: "plan"; task: UnplannedTask };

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
type Proposal = { preview: DragPreview; commit: () => void } | null;

type Times = { startsAt: Date; endsAt: Date };
type Values = Partial<Pick<TaskView, "dueDate" | "dueTime" | "estimateMinutes">>;

export function useCalendarDrag(snapshot: CalendarSnapshot) {
  const t = useTranslations("Calendar");
  const locale = useLocale() as Locale;
  const tasks = useTasks();
  const zoom = useZoom();
  const [preview, setPreview] = useState<DragPreview | null>(null);
  // What was marked stays behind the form that it opened.
  const [marked, setMarked] = useState<DragPreview | null>(null);
  if (marked && !tasks.adding) setMarked(null);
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
  const when = (entry: EntryView) =>
    eventTimeText(
      entry.allDay
        ? entry
        : { allDay: false, startsAt: new Date(entry.startsAt), endsAt: new Date(entry.endsAt) },
      settings,
    );
  const local = (instant: Date) => {
    const text = localTimeAt(instant, timeZone);
    return { dueDate: text.slice(0, 10), dueTime: text.slice(11) };
  };
  const timesOf = (startsAt: Date, minutes: number): Times => ({
    startsAt,
    endsAt: new Date(startsAt.getTime() + minutes * 60_000),
  });

  /** The entry as it will be after the change. */
  function changed({ task }: EntryView, { dueDate, dueTime, estimateMinutes }: Values) {
    const next: TaskEntry = {
      ...task,
      ...(dueDate && { date: dueDate }),
      ...(dueTime !== undefined && { dueTime: dueTime && `${dueTime}:00` }),
      ...(estimateMinutes !== undefined && { estimateMinutes }),
    };
    if (dueTime) next.lastDate = null;
    else if (dueDate && task.lastDate) {
      next.lastDate = addDays(task.lastDate, daysBetween(task.date, dueDate));
    }
    return entryOf(next, timeZone);
  }

  /** Saves a task as it was dropped, through the queue of the tasks. */
  function save(entry: EntryView, values: Values, type: "move" | "resize") {
    const view = taskOf(entry);
    const names = Object.keys(values) as (keyof Values)[];
    if (names.every((name) => values[name] === view[name])) return;
    const key = type === "resize" ? "resized" : "moved";
    const { title } = entry;
    const text = t(`notice.${key}`, { title, when: when(changed(entry, values)) });
    tasks.reschedule(view, values, text);
  }

  function timed(source: { type: "move" | "resize"; event: TimedEntry }, grab: Spot, to: Spot): Proposal {
    const { type, event } = source;
    const first = to.days[0]!;
    const wall = (spot: Spot) => daysBetween(first, spot.day) * dayMinutes + spot.minute;
    const by = wall(to) - wall(grab);
    const present = { startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) };
    const length = present.endsAt.getTime() - present.startsAt.getTime();
    const edge = wallOf(type === "move" ? present.startsAt : present.endsAt, first, timeZone);
    const next = type === "move" ? movedStart(edge, by, to.days.length) : shifted(edge, by);
    let times: Times = present;
    let values: Values = {};
    if (next !== edge && type === "move") {
      const startsAt = instantAt(next, first, timeZone);
      times = { startsAt, endsAt: new Date(startsAt.getTime() + length) };
      values = local(startsAt);
    } else if (next !== edge) {
      const wanted = (instantAt(next, first, timeZone).getTime() - present.startsAt.getTime()) / 60_000;
      const minutes = Math.min(Math.max(Math.round(wanted), stepMinutes), maxEstimateMinutes);
      times = timesOf(present.startsAt, minutes);
      values = { estimateMinutes: minutes };
    }
    return {
      preview: axisPreview(times, to.days),
      commit: () => {
        if (next !== edge) save(event, values, type);
      },
    };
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

  /** The point in time under the pointer, for a task that gets a time. */
  function startAt(to: Spot) {
    const first = to.days[0]!;
    const wall = daysBetween(first, to.day) * dayMinutes + to.minute;
    return instantAt(plannedStart(wall, to.days.length), first, timeZone);
  }

  function plan(task: UnplannedTask, to: Spot): Proposal {
    const startsAt = startAt(to);
    const minutes = task.estimateMinutes ?? defaultMinutes;
    return {
      preview: axisPreview(timesOf(startsAt, minutes), to.days),
      commit: () => {
        const focused = !!document.activeElement?.matches(`[data-unplanned="${task.id}"]`);
        const values = { ...local(startsAt), estimateMinutes: minutes };
        tasks.reschedule(taskOfUnplanned(task), values, t("notice.planned", { title: task.title }));
        if (focused) focusAgain("[data-unplanned-heading]");
      },
    };
  }

  /** A task without a time gets one on the axis. */
  function time(entry: EntryView, to: Spot): Proposal {
    const startsAt = startAt(to);
    return {
      preview: axisPreview(timesOf(startsAt, entry.task.estimateMinutes ?? defaultMinutes), to.days),
      commit: () => save(entry, local(startsAt), "move"),
    };
  }

  /** A task that is dragged off the axis loses its time. */
  function untime(entry: EntryView, day: PlainDate): Proposal {
    return {
      preview: {
        type: "days",
        days: [day],
        text: eventTimeText({ allDay: true, startDate: day, endDate: day }, settings),
      },
      commit: () => save(entry, { dueDate: day, dueTime: null }, "move"),
    };
  }

  function byDays(entry: EntryView, grabbed: PlainDate, to: PlainDate): Proposal {
    const days = daysBetween(grabbed, to);
    const { first, last } = entryDays(entry, timeZone);
    const from = addDays(first, days)!;
    const length = daysBetween(first, last);
    const landing = Array.from({ length: length + 1 }, (_, index) => addDays(from, index)!);
    return {
      preview: {
        type: "days",
        days: landing,
        text: eventTimeText(
          { allDay: true, startDate: from, endDate: landing.at(-1)! },
          settings,
        ),
      },
      // By days it keeps its time, also one that the clock skips on that day.
      commit: () => {
        if (days !== 0) save(entry, { dueDate: addDays(entry.task.date, days)! }, "move");
      },
    };
  }

  function press(source: DragSource, event: PointerEvent<HTMLElement>) {
    const element = event.currentTarget;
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
      // An entry can go from the row above to the axis.
      scroll: edgeScroller(true),
      onStart: (start) => {
        focused = box.contains(document.activeElement);
        box.setAttribute("data-lifted", "");
        document.documentElement.setAttribute("data-dragging-entry", "");
        if (source.type === "move" || source.type === "resize") grab = onAxis(start);
      },
      onMove: (point) => {
        if (source.type === "days") {
          const spot = onAxis(point);
          if (spot) return show(time(source.event, spot));
          const to = onDay(point);
          return show(to && grabbedDay ? byDays(source.event, grabbedDay, to) : null);
        }
        const to = onAxis(point);
        if (!to) {
          const day = source.type === "move" ? onDay(point) : null;
          return show(day && source.type === "move" ? untime(source.event, day) : null);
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
        const key = "event" in source ? entryKey(source.event) : "";
        const refocus = () => {
          if (focused && key) focusAgain(`[data-event="${key}"]`);
        };
        proposal.commit();
        // At once, as it may stand in another day now.
        refocus();
      },
    });
    if (cancel) running.current = cancel;
  }

  /** The time that passes between two times of the clock of a day. */
  const minutesBetween = (day: PlainDate, start: number, end: number) =>
    (instantAt(end, day, timeZone).getTime() - instantAt(start, day, timeZone).getTime()) / 60_000;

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
      // A pen that moves at once scrolls.
      penWaits: true,
      scroll: edgeScroller(true),
      onStart: (start) => {
        anchor = minuteAt(start);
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
        tasks.openNew(
          null,
          newTaskAt(
            { day, minute: range.start, minutes: minutesBetween(day, range.start, range.end) },
            timeZone,
          ),
          { prefilled: true },
        );
      },
    });
    if (cancel) running.current = cancel;
  }

  return {
    drag: { press, mark, preview: preview ?? (tasks.adding ? marked : null) },
  };
}
