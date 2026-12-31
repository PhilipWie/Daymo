// Dates, with the part of the day that follows them.

import { addMonths, fromDayNumber, toDayNumber, validDay, weekdayOf } from "./calendar";
import { match, withPeriod, type DateValue, type Match } from "./matches";
import { dayPeriodAt, periodNoun } from "./periods";
import { timeFollows } from "./times";
import type { Token } from "./tokens";
import {
  amountWords,
  isOpen,
  nextWord,
  nextWords,
  numberWords,
  set,
  table,
  weekdayNames,
  wordAt,
} from "./words";

const monthNames = table({
  januar: 1, january: 1, jänner: 1, jan: 1,
  februar: 2, february: 2, feb: 2,
  märz: 3, maerz: 3, march: 3, mär: 3, mar: 3,
  april: 4, apr: 4,
  mai: 5, may: 5,
  juni: 6, june: 6, jun: 6,
  juli: 7, july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, october: 10, okt: 10, oct: 10,
  november: 11, nov: 11,
  dezember: 12, december: 12, dez: 12, dec: 12,
});
/** Month names that can stand before the day, as in "Dec 24". */
const monthFirst = set(
  "january february march april may june july august september october november december " +
    "feb mar apr jun jul aug sep sept oct nov dec",
);

export type Unit = "day" | "week" | "month" | "year";
export const units = table<Unit>({
  tag: "day", tage: "day", tagen: "day", day: "day", days: "day",
  woche: "week", wochen: "week", week: "week", weeks: "week",
  monat: "month", monate: "month", monaten: "month", month: "month", months: "month",
  jahr: "year", jahre: "year", jahren: "year", year: "year", years: "year",
});
const todayWords = set("heute today");
const overmorrowWords = set("übermorgen uebermorgen");
/** Before "morgen", these make it the morning and not tomorrow. */
const morningMarkers = set(
  "guten good schönen schoenen am der den dem ein einen jeden heute gestern the früh frueh",
);
const pastWords = set("letzten letzte letzter letztes last vergangenen seit since");
const notBeforeWeek = set(
  "anfang ende mitte start beginning end middle vor nach before after seit since " +
    "der die das den dem the a an",
);
/** Before a number with dots, these make it a section or a version. */
const numberingWords = set(
  "version v release kapitel chapter abschnitt section punkt teil ziffer nr nr. no",
);

const dateMatch = (tokens: Token[], from: number, to: number, value: DateValue) =>
  match({ kind: "date", value }, tokens, from, to);

/** A count of 1 to 999, in digits or as a word. */
export function count(word: string): number | null {
  if (/^[1-9]\d{0,2}$/.test(word)) return Number(word);
  return numberWords.get(word) ?? null;
}

/** The next such date that is not in the past, or the date of the given year. */
function calendarDate(month: number, day: number, year: number | null): DateValue | null {
  if (year !== null) {
    const found = validDay(year, month, day);
    return year >= 1 && found !== null ? () => found : null;
  }
  // A leap year, so that 29 February is possible.
  if (validDay(2000, month, day) === null) return null;
  return (today) => {
    // At most eight years lie between two leap years.
    for (let next = fromDayNumber(today).year; ; next += 1) {
      const found = validDay(next, month, day);
      if (found !== null && found >= today) return found;
    }
  };
}

const yearOf = (word: string) => (/^(19|2\d)\d\d$/.test(word) ? Number(word) : null);

const fullYear = (written: string | undefined) =>
  written === undefined ? null : Number(written) + (written.length === 2 ? 2000 : 0);

/**
 * "bis 15.10": a date without its last dot, which only a word before it can make
 * one. An amount after it, as in "bis 2.5 Prozent", is no date.
 */
export function undottedDate(tokens: Token[], index: number): Match | null {
  const parsed = /^(\d\d?)\.(\d\d?)$/.exec(wordAt(tokens, index));
  if (!parsed || amountWords.has(nextWord(tokens, index + 1))) return null;
  const value = calendarDate(Number(parsed[2]), Number(parsed[1]), null);
  return value && following(tokens, dateMatch(tokens, index, index + 1, value));
}

function numericDate(tokens: Token[], index: number): Match | null {
  const token = tokens[index]!;
  const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(token.word);
  // The dot after the month belongs to the date: "24.12." but not "2.10".
  // Two digits are a year only if day or month cannot be read as a version number:
  // both written with two digits ("24.12.27"), or no release like "1.2.10".
  const dotted =
    /^(\d\d?)\.(\d\d?)\.(?:(\d{4})[.,;:!?]*|[,;:!?]*)$/.exec(token.lower) ??
    /^(\d\d)\.(\d\d)\.(\d\d)[.,;:!?]*$/.exec(token.lower);
  if (!iso && (!dotted || numberingWords.has(tokens[index - 1]?.lower ?? ""))) return null;
  const value = iso
    ? calendarDate(Number(iso[2]), Number(iso[3]), Number(iso[1]))
    : calendarDate(Number(dotted![2]), Number(dotted![1]), fullYear(dotted![3]));
  if (!value) return null;
  const found = dateMatch(tokens, index, index + 1, value);
  // `wordEnd` would cut off the dot of "24.12.".
  if (dotted && !dotted[3]) found.end = token.start + token.lower.replace(/[^.\d].*$/, "").length;
  return found;
}

/** "24. Dezember", "24 December 2027", "Dec 24" and "December 24th, 2027". */
function namedDate(tokens: Token[], index: number): Match | null {
  const token = tokens[index]!;
  const next = tokens[index + 1];
  if (!next) return null;
  let day: number;
  let month: number;

  const dayFirst = /^([0-3]?\d)(\.|st|nd|rd|th)?$/.exec(token.lower);
  const named = monthNames.get(next.word);
  if (dayFirst && named) {
    // "may" and "march" are also verbs, and "Jan" is also a name.
    if ((next.word === "may" || next.word === "march") && !next.capitalised) return null;
    if (next.word === "jan" && dayFirst[2] !== ".") return null;
    day = Number(dayFirst[1]);
    month = named;
  } else {
    const name = token.lower.endsWith(".") ? token.word : token.lower;
    const number = /^([0-3]?\d)(st|nd|rd|th)?$/.exec(next.word);
    if (!monthFirst.has(name) || !number) return null;
    if ((name === "may" || name === "march") && !token.capitalised) return null;
    day = Number(number[1]);
    month = monthNames.get(name)!;
  }

  // A comma may stand before the year.
  const beforeYear = next.lower;
  const mayContinue = next.open || beforeYear.endsWith(",") || /^[a-zä]+\.$/.test(beforeYear);
  const after = tokens[index + 2];
  const year = after && mayContinue ? yearOf(after.word) : null;
  const value = calendarDate(month, day, year);
  return value && dateMatch(tokens, index, index + (year === null ? 2 : 3), value);
}

function tomorrow(tokens: Token[], index: number): Match | null {
  const token = tokens[index]!;
  const before = tokens[index - 1];
  if (before?.open && (morningMarkers.has(before.word) || weekdayNames.has(before.word))) {
    return null;
  }
  // A capitalised "Morgen" inside a sentence is the noun, unless a time follows.
  const continued =
    token.open && (timeFollows(tokens, index + 1) || dayPeriodAt(tokens, index + 1) !== null);
  if (token.capitalised && index > 0 && before?.word !== "bis" && !continued) return null;
  return dateMatch(tokens, index, index + 1, (today) => today + 1);
}

/** "in 3 Tagen", "in two weeks". */
function relativeDate(tokens: Token[], index: number): Match | null {
  const amount = count(nextWord(tokens, index + 1));
  const unit = units.get(nextWord(tokens, index + 2));
  if (amount === null || !unit) return null;
  const value: DateValue =
    unit === "day"
      ? (today) => today + amount
      : unit === "week"
        ? (today) => today + 7 * amount
        : (today) => addMonths(today, unit === "month" ? amount : 12 * amount);
  return dateMatch(tokens, index, index + 3, value);
}

function dayWord(tokens: Token[], index: number): Match | null {
  const word = wordAt(tokens, index);
  if (todayWords.has(word)) return dateMatch(tokens, index, index + 1, (today) => today);
  if (word === "morgen") return tomorrow(tokens, index);
  if (word === "tonight") {
    const found = dateMatch(tokens, index, index + 1, (today) => today);
    return { ...found, period: { name: "evening", own: null } };
  }
  const english = word === "this" ? periodNoun(nextWord(tokens, index + 1)) : undefined;
  if (english) {
    const found = dateMatch(tokens, index, index + 2, (today) => today);
    return { ...found, period: { name: english, own: null } };
  }
  if (word === "tomorrow") return dateMatch(tokens, index, index + 1, (today) => today + 1);
  if (overmorrowWords.has(word)) return dateMatch(tokens, index, index + 1, (today) => today + 2);
  if (word === "in") return relativeDate(tokens, index);

  const start = word === "the" && isOpen(tokens, index) ? index + 1 : index;
  if (
    wordAt(tokens, start) === "day" &&
    nextWord(tokens, start + 1) === "after" &&
    nextWord(tokens, start + 2) === "tomorrow"
  ) {
    return dateMatch(tokens, index, start + 3, (today) => today + 2);
  }
  return null;
}

/** "nächste Woche" is its Monday, "next month" its first day. */
function nextPeriodOfTime(tokens: Token[], index: number): Match | null {
  const word = wordAt(tokens, index);
  if (!nextWords.has(word) || /^(this|diese)/.test(word)) return null;
  const unit = nextWord(tokens, index + 1);
  // "Ende nächster Woche" or "der nächsten Woche" is not the Monday.
  const before = tokens[index - 1];
  if (before?.open && notBeforeWeek.has(before.word)) return null;
  if (unit === "monat" || unit === "month") {
    return dateMatch(tokens, index, index + 2, (today) => {
      const { year, month } = fromDayNumber(today);
      return toDayNumber({ year, month: month + 1, day: 1 });
    });
  }
  if (unit !== "woche" && unit !== "week") return null;
  // "next week on Friday".
  const connector = nextWord(tokens, index + 2);
  const at = connector === "am" || connector === "on" ? index + 3 : index + 2;
  const wanted = weekdayNames.get(nextWord(tokens, at));
  const value: DateValue = (today) => today + 7 - weekdayOf(today) + (wanted ?? 0);
  return dateMatch(tokens, index, wanted === undefined ? index + 2 : at + 1, value);
}

/** "Freitagabend". With an "s" it is every week, see `repeats.ts`. */
export function compoundWeekday(word: string) {
  const parsed = /^(.+?(?:tag|woch|abend))(abend|morgen|mittag|nachmittag|vormittag)(s?)$/.exec(
    word,
  );
  const weekday = parsed && weekdayNames.get(parsed[1]!);
  if (!parsed || weekday === null || weekday === undefined) return null;
  return { weekday, period: periodNoun(parsed[2]!)!, plural: parsed[3] === "s" };
}

/** A weekday with or without "next": the first such day after today. */
function weekday(tokens: Token[], index: number): Match | null {
  const hasNext = nextWords.has(wordAt(tokens, index)) && isOpen(tokens, index);
  const at = hasNext ? index + 1 : index;
  const compound = compoundWeekday(wordAt(tokens, at));
  if (compound?.plural) return null;
  const wanted = compound?.weekday ?? weekdayNames.get(wordAt(tokens, at));
  const before = tokens[at - 1];
  if (wanted === undefined || (before?.open && pastWords.has(before.word))) return null;
  let to = at + 1;
  // "Friday next week".
  const unit = nextWord(tokens, at + 2);
  const nextWeek =
    !compound && nextWords.has(nextWord(tokens, at + 1)) && (unit === "woche" || unit === "week");
  if (nextWeek) to = at + 3;
  const found = dateMatch(tokens, index, to, (today) => {
    if (nextWeek) return today + 7 - weekdayOf(today) + wanted;
    let day = today + 1;
    while (weekdayOf(day) !== wanted) day += 1;
    return day;
  });
  return compound ? { ...found, period: { name: compound.period, own: null } } : found;
}

function following(tokens: Token[], found: Match | null): Match | null {
  if (!found || found.period || !isOpen(tokens, found.to - 1)) {
    // "24.12." ends with a dot but goes on.
    if (!found || found.period || !/\d\.$/.test(tokens[found.to - 1]!.lower)) return found;
  }
  return withPeriod(found, tokens, dayPeriodAt(tokens, found.to));
}

/** A date that is written with a day or a number, which "am" and "on" can introduce. */
export function calendarPhrase(tokens: Token[], index: number): Match | null {
  if (!tokens[index]) return null;
  return following(
    tokens,
    numericDate(tokens, index) ??
      namedDate(tokens, index) ??
      nextPeriodOfTime(tokens, index) ??
      weekday(tokens, index),
  );
}

export function dateAt(tokens: Token[], index: number): Match | null {
  if (!tokens[index]) return null;
  return following(tokens, dayWord(tokens, index)) ?? calendarPhrase(tokens, index);
}
