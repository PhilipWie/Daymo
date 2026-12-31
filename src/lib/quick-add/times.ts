// Times of day.

import { match, type Match, type TimeValue } from "./matches";
import { timeAdverbs, timePeriodAt, type PeriodName } from "./periods";
import type { Token } from "./tokens";
import {
  amountWords,
  isArticle,
  isOpen,
  monthNames,
  nextWord,
  numberWords,
  set,
  wordAt,
} from "./words";

const timeMatch = (
  tokens: Token[],
  from: number,
  to: number,
  hour: number,
  { offset = 0, exact = false, spoken = false }: Partial<TimeValue> = {},
) => match({ kind: "time", value: { hour, offset, exact, spoken } }, tokens, from, to);

/** An hour from 1 to 12, in digits or as a word. */
function clockHour(word: string): number | null {
  if (word === "eins") return 1;
  if (/^(1[0-2]|[1-9])$/.test(word)) return Number(word);
  return isArticle(word) ? null : (numberWords.get(word) ?? null);
}

/** "halb drei", "Viertel nach 3", "quarter to three", "half past two". */
function spokenTime(tokens: Token[], index: number): Match | null {
  const word = wordAt(tokens, index);
  let offset: number | null = null;
  let at = index + 1;
  if (word === "halb") offset = -30;
  else if (word === "viertel" || word === "quarter" || word === "half") {
    const direction = nextWord(tokens, index + 1);
    at = index + 2;
    if (word === "half") offset = direction === "past" ? 30 : null;
    else if (direction === "nach" || direction === "past") offset = 15;
    else if (direction === "vor" || direction === "to") offset = -15;
  }
  if (offset === null) return null;
  const hour = clockHour(nextWord(tokens, at));
  return hour === null ? null : timeMatch(tokens, index, at + 1, hour, { offset, spoken: true });
}

const englishWeekdays = set(
  "monday tuesday wednesday thursday friday saturday sunday " +
    "mondays tuesdays wednesdays thursdays fridays saturdays sundays",
);
const englishDays = set("today tomorrow tonight daily weekly");
const englishUnits = set("day days week weeks month months year years weekday");
/** Month names that German does not share. */
const englishMonths = set("january february march may june july october december oct dec");

/**
 * Whether English words for a day start here. After "am" they say that it means
 * the morning, because German would not go on like this.
 */
function englishDayAt(tokens: Token[], index: number): boolean {
  const word = wordAt(tokens, index);
  const next = nextWord(tokens, index + 1);
  if (englishDays.has(word) || englishWeekdays.has(word)) return true;
  if (word === "on") return englishDayAt(tokens, index + 1) || /^\d/.test(next);
  if (word === "next" || word === "this" || word === "coming") {
    return englishWeekdays.has(next) || /^(week|month|morning|evening|afternoon)$/.test(next);
  }
  if (word === "every" || word === "each") {
    return next === "other" || englishUnits.has(next) || englishWeekdays.has(next);
  }
  if (word === "in") {
    const counted = /^\d+$/.test(next) || numberWords.has(next);
    return counted && englishUnits.has(nextWord(tokens, index + 2));
  }
  if (word === "the") return englishDayAt(tokens, index + 1);
  if (word === "day") return next === "after" && nextWord(tokens, index + 2) === "tomorrow";
  if (englishMonths.has(word)) return /^\d\d?(st|nd|rd|th)?$/.test(next);
  return /^\d\d?(st|nd|rd|th)?$/.test(word) && englishMonths.has(next);
}

/**
 * Whether "14.30" without "Uhr" is a time: always after "um" or "at", and after
 * "bis", "ab" and the like only on the quarters of an hour. There is no month 00,
 * 15, 30 or 45, and "2.50" is more likely a price.
 */
export type Dots = "time" | "unlessDate" | "none";

const quarters = new Set([0, 15, 30, 45]);

/** Whether what surrounds "9 am" says that "am" is not the German word. */
function morningAt(tokens: Token[], index: number): boolean {
  const am = tokens[index + 1]!;
  const after = tokens[index + 2];
  const before = tokens[index - 1];
  const dayBefore =
    before?.open && (englishDays.has(before.word) || englishWeekdays.has(before.word));
  return (
    // Punctuation, the end, a tag, a project or a priority follow.
    !am.open ||
    !after ||
    /^[#@!]/.test(after.lower) ||
    monthNames.has(after.word) ||
    !!dayBefore ||
    englishDayAt(tokens, index + 2)
  );
}

/** "14 Uhr", "14:30", "14.30 Uhr", "2pm", "2:30 p.m." and "noon". */
function clockTime(
  tokens: Token[],
  index: number,
  introduced: boolean,
  dots: Dots = introduced ? "time" : "none",
): Match | null {
  const token = tokens[index]!;
  if (token.word === "noon" || token.word === "mittags") {
    return timeMatch(tokens, index, index + 1, 12, { exact: true });
  }
  const parsed = /^(\d\d?)(?:([:.])([0-5]\d))?(am|pm|a\.m|p\.m)?$/.exec(token.word);
  if (!parsed) return null;
  const [, hourText, separator, minuteText, attached] = parsed;
  const hour = Number(hourText);
  const minute = Number(minuteText ?? 0);
  const following = nextWord(tokens, index + 1);

  let half = attached?.charAt(0);
  let to = index + 1;
  if (!half && (following === "pm" || following === "p.m")) {
    half = "p";
    to += 1;
  } else if (!half && (following === "am" || following === "a.m")) {
    // "am" is also German, as in "2 am Bahnhof".
    if (following === "a.m" || separator === ":" || introduced || morningAt(tokens, index)) {
      half = "a";
      to += 1;
    }
  }
  if (half) {
    if (hour < 1 || hour > 12) return null;
    const full = (hour % 12) + (half === "p" ? 12 : 0);
    return timeMatch(tokens, index, to, full, { offset: minute, exact: true });
  }
  if (hour > 23) return null;
  if (following === "uhr") return timeMatch(tokens, index, index + 2, hour, { offset: minute });
  const dotted =
    separator === "." &&
    (dots === "time" || (dots === "unlessDate" && quarters.has(minute) && !amountWords.has(following)));
  if (separator === ":" || dotted) {
    return timeMatch(tokens, index, index + 1, hour, { offset: minute });
  }
  return null;
}

/** Extends a time by the part of the day that follows it. */
function withSuffix(tokens: Token[], found: Match): Match {
  const period = isOpen(tokens, found.to - 1) ? timePeriodAt(tokens, found.to) : null;
  return period ? inPeriod(tokens, found, found.from, period.to, period.name) : found;
}

function inPeriod(
  tokens: Token[],
  found: Match,
  from: number,
  to: number,
  period: PeriodName,
): Match {
  const value = { ...(found as Match & { kind: "time" }).value, period };
  return match({ kind: "time", value }, tokens, from, to);
}

/** A bare hour with a part of the day: "8 in the evening", "um 8 abends". */
function hourWithPeriod(tokens: Token[], index: number, introduced: boolean): Match | null {
  const token = tokens[index]!;
  const hour = /^(1[0-2]|[1-9])$/.test(token.word) && token.open ? Number(token.word) : null;
  const period = hour === null ? null : timePeriodAt(tokens, index + 1);
  // Without "um" or "at", only the English forms make a number a time.
  const word = wordAt(tokens, index + 1);
  if (!period || !(introduced || word === "in" || word === "at")) return null;
  const found = timeMatch(tokens, index, index + 1, hour!);
  return inPeriod(tokens, found, index, period.to, period.name);
}

/**
 * A time without "um" or "at". A bare number is never one. `introduced` says
 * that a word stands before it which announces a time. Only "um" and "at", or
 * another time, also make "14.30" one: after "bis" it can be a date.
 */
export function timeAt(
  tokens: Token[],
  index: number,
  introduced = false,
  dots: Dots = introduced ? "time" : "none",
): Match | null {
  if (!tokens[index]) return null;
  // "abends um 8", "morgens 7 Uhr".
  const adverb = timeAdverbs.get(wordAt(tokens, index));
  if (adverb && isOpen(tokens, index)) {
    const connector = wordAt(tokens, index + 1);
    const um = (connector === "um" || connector === "at") && isOpen(tokens, index + 1);
    const at = um ? index + 2 : index + 1;
    const time =
      tokens[at] &&
      (spokenTime(tokens, at) ??
        clockTime(tokens, at, um) ??
        (um && /^(1[0-2]|[1-9])$/.test(wordAt(tokens, at))
          ? timeMatch(tokens, at, at + 1, Number(wordAt(tokens, at)), { spoken: true })
          : null));
    if (time) return inPeriod(tokens, time, index, time.to, adverb);
  }
  const found =
    spokenTime(tokens, index) ??
    clockTime(tokens, index, introduced, dots) ??
    hourWithPeriod(tokens, index, introduced);
  return found && withSuffix(tokens, found);
}

/** Whether a time starts here, with or without "um" or "at". */
export function timeFollows(tokens: Token[], index: number): boolean {
  const word = wordAt(tokens, index);
  const introduced = (word === "um" || word === "at") && isOpen(tokens, index);
  return timeAt(tokens, introduced ? index + 1 : index, introduced) !== null;
}
