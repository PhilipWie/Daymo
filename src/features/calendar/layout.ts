// Where the timed events of one day stand on the time axis. The axis is the wall
// clock from 0 to 24 hours, also on days with a clock change.
import type { PlainDate } from "@/lib/format";
import { localTimeAt } from "@/lib/time-zone";

import { eventDays, isBar } from "./rows";
import { eventKey, type EventView, type TimedEventView } from "./types";
import { defaultZoom, minPieceMinutes } from "./zoom";

export const dayMinutes = 24 * 60;

export type Piece = {
  event: TimedEventView;
  /**
   * The box to draw, in minutes of the wall clock. At least as long as the
   * minimum, so not always the times of the event.
   */
  start: number;
  end: number;
  /** Goes on before or after this day. */
  continuesBefore: boolean;
  continuesAfter: boolean;
  /** From 0, of `columns` that the overlapping pieces share. */
  column: number;
  columns: number;
};

function minutesOfDay(instant: string, timeZone: string) {
  const local = localTimeAt(new Date(instant), timeZone);
  const minute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14));
  return { date: local.slice(0, 10), minute };
}

function pieceOf(event: TimedEventView, day: PlainDate, timeZone: string, min: number) {
  const { first, last } = eventDays(event, timeZone);
  if (day < first || day > last) return [];
  const continuesBefore = first < day;
  const continuesAfter = last > day;
  let start = continuesBefore ? 0 : minutesOfDay(event.startsAt, timeZone).minute;
  const ending = minutesOfDay(event.endsAt, timeZone);
  // Later than this day also for an end at the midnight after it.
  let end = ending.date > day ? dayMinutes : ending.minute;
  // Also for an end that a clock change puts before the start.
  end = Math.max(end, start + min);
  if (end > dayMinutes) {
    end = dayMinutes;
    start = Math.min(start, dayMinutes - min);
  }
  return [{ event, start, end, continuesBefore, continuesAfter, column: 0, columns: 1 }];
}

/**
 * The pieces of a day by their start, the longer one first. `min` is how long a
 * piece is drawn at least, which depends on the size of the hours.
 */
export function layoutDay(
  events: EventView[],
  day: PlainDate,
  timeZone: string,
  min = minPieceMinutes(defaultZoom),
): Piece[] {
  const pieces: Piece[] = events
    .flatMap((event) => (event.allDay || isBar(event) ? [] : pieceOf(event, day, timeZone, min)))
    .sort((a, b) => a.start - b.start || b.end - a.end || eventKey(a.event).localeCompare(eventKey(b.event)));

  // A group is a chain of overlaps. `ends` has the end of each of its columns.
  let group: Piece[] = [];
  let ends: number[] = [];
  let groupEnd = 0;
  const close = () => {
    for (const piece of group) piece.columns = ends.length;
    group = [];
    ends = [];
  };
  for (const piece of pieces) {
    if (piece.start >= groupEnd) close();
    let column = ends.findIndex((end) => end <= piece.start);
    if (column < 0) column = ends.length;
    piece.column = column;
    ends[column] = piece.end;
    group.push(piece);
    groupEnd = Math.max(groupEnd, piece.end);
  }
  close();
  return pieces;
}

/** In place of the overlapping pieces that have no column of their own. */
export type Rest = Pick<Piece, "start" | "end" | "column" | "columns"> & { count: number };

/**
 * At most `max` columns. A group that needs more keeps all but the last one, in
 * which the rest of its pieces are counted. Takes the result of `layoutDay`.
 */
export function capColumns(pieces: Piece[], max = 3): { shown: Piece[]; rest: Rest[] } {
  const shown: Piece[] = [];
  const rest: Rest[] = [];
  let groupEnd = 0;
  let counted: Rest | undefined;
  for (const piece of pieces) {
    if (piece.start >= groupEnd) counted = undefined;
    groupEnd = Math.max(groupEnd, piece.end);
    if (piece.columns <= max) shown.push(piece);
    else if (piece.column < max - 1) shown.push({ ...piece, columns: max });
    else if (counted) {
      counted.end = Math.max(counted.end, piece.end);
      counted.count += 1;
    } else {
      counted = { start: piece.start, end: piece.end, column: max - 1, columns: max, count: 1 };
      rest.push(counted);
    }
  }
  return { shown, rest };
}
