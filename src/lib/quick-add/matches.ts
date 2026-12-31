// What a phrase matcher returns.

import type { TaskPriority } from "../task-values";
import type { PeriodName } from "./periods";
import type { Repetition } from "./recurrence";
import type { Token } from "./tokens";

/** A date as it was written. It is resolved against today's date later. */
export type DateValue = (today: number) => number;

/** A time as it was written. A part of the day can still change the hour. */
export type TimeValue = {
  hour: number;
  /** Minutes to add, such as -30 for "halb drei". */
  offset: number;
  /** "2pm" and "noon" say which half of the day it is. */
  exact: boolean;
  /** "um 3" and "halb drei" are read as in speech. */
  spoken: boolean;
  period?: PeriodName;
};

export type Found =
  | { kind: "date"; value: DateValue }
  | { kind: "time"; value: TimeValue }
  | { kind: "repeat"; value: Repetition }
  | { kind: "tag"; value: string }
  | { kind: "project"; value: string }
  | { kind: "priority"; value: TaskPriority };

export type Match = Found & {
  /** The first token of the phrase, without a connecting word. */
  from: number;
  /** The first token after the phrase. */
  to: number;
  /** Where the phrase ends in the original text. */
  end: number;
  /**
   * The part of the day of a date or a repetition. `to` and `end` are those of
   * its words, or `null` if one word says both, as in "Freitagabend".
   */
  period?: { name: PeriodName; own: { from: number; to: number; end: number } | null };
  /** A date that only counts if it is not before today. */
  upcoming?: boolean;
};

/** Tokens in which nothing is recognised, such as a range of times. */
export type Skip = { kind: "skip"; to: number };

export const match = (found: Found, tokens: Token[], from: number, to: number): Match => ({
  ...found,
  from,
  to,
  end: tokens[to - 1]!.wordEnd,
});

/** Adds the part of the day that follows as words of its own. */
export function withPeriod(
  found: Match,
  tokens: Token[],
  period: { name: PeriodName; to: number } | null,
): Match {
  if (!period) return found;
  const own = { from: found.to, to: period.to, end: tokens[period.to - 1]!.wordEnd };
  return { ...found, period: { name: period.name, own } };
}

/** Where the next phrase can start. */
export const after = (found: Match | Skip) =>
  found.kind === "skip" ? found.to : (found.period?.own?.to ?? found.to);
