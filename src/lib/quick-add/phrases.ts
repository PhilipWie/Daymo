// The German and English phrases. A matcher looks at a few tokens from one
// position, so that the whole text is read in linear time. No regular expression
// here can backtrack badly: each is anchored and runs on a single token.

import { maxLength } from "../task-input";
import type { TaskPriority } from "../task-values";
import { addMonths, fromDayNumber, validDay, weekdayOf } from "./calendar";
import type { Repetition } from "./recurrence";
import type { Token } from "./tokens";

/** A date as it was written. It is resolved against today's date later. */
export type DateValue = (today: number) => number;

export type Found =
  | { kind: "date"; value: DateValue }
  | { kind: "time"; value: number } // minutes since midnight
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
};

const table = <Value>(entries: Record<string, Value>) => new Map(Object.entries(entries));
const set = (words: string) => new Set(words.split(" "));

const weekdayNames = table({
  montag: 0, monday: 0,
  dienstag: 1, tuesday: 1,
  mittwoch: 2, wednesday: 2,
  donnerstag: 3, thursday: 3,
  freitag: 4, friday: 4,
  samstag: 5, sonnabend: 5, saturday: 5,
  sonntag: 6, sunday: 6,
});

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

const numberWords = table({
  ein: 1, eine: 1, einem: 1, einer: 1, a: 1, an: 1, one: 1,
  zwei: 2, two: 2,
  drei: 3, three: 3,
  vier: 4, four: 4,
  fünf: 5, fuenf: 5, five: 5,
  sechs: 6, six: 6,
  sieben: 7, seven: 7,
  acht: 8, eight: 8,
  neun: 9, nine: 9,
  zehn: 10, ten: 10,
  elf: 11, eleven: 11,
  zwölf: 12, zwoelf: 12, twelve: 12,
});

type Unit = "day" | "week" | "month" | "year";
const units = table<Unit>({
  tag: "day", tage: "day", tagen: "day", day: "day", days: "day",
  woche: "week", wochen: "week", week: "week", weeks: "week",
  monat: "month", monate: "month", monaten: "month", month: "month", months: "month",
  jahr: "year", jahre: "year", jahren: "year", year: "year", years: "year",
});
const frequencies = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" } as const;

// German words are accepted with any capital. The English ones are names of
// meetings when they are capitalised, as in "Daily vorbereiten".
const germanAdverbs = table<Unit>({
  täglich: "day", taeglich: "day",
  wöchentlich: "week", woechentlich: "week",
  monatlich: "month",
  jährlich: "year", jaehrlich: "year",
});
const englishAdverbs = table<Unit>({
  daily: "day", weekly: "week", monthly: "month", yearly: "year", annually: "year",
});
const every = set("jeden jede jedes every each alle");
const second = set("zweiten zweite zweites other second");
const workdays = [0, 1, 2, 3, 4];

const priorities = table<TaskPriority>({
  "!hoch": "high", "!high": "high", "!1": "high",
  "!mittel": "medium", "!medium": "medium", "!2": "medium",
  "!niedrig": "low", "!low": "low", "!3": "low",
});

const todayWords = set("heute today");
const overmorrowWords = set("übermorgen uebermorgen");
/** Before "morgen", these make it the morning and not tomorrow. */
const morningMarkers = set(
  "guten good schönen schoenen am der den dem ein einen jeden heute gestern the früh frueh",
);
const nextWords = set(
  "nächsten naechsten nächste naechste nächster naechster nächstes naechstes " +
    "kommenden kommende kommender next coming this diesen diese",
);
const pastWords = set("letzten letzte letzter letztes last vergangenen seit since");
/** Before a number with dots, these make it a section or a version. */
const numberingWords = set(
  "version v release kapitel chapter abschnitt section punkt teil ziffer nr nr. no",
);
const followsBareHour = set("with mit");
/** "a", "an" and the forms of "ein", which are no counts of hours or intervals. */
const isArticle = (word: string) => word === "a" || word === "an" || /^ein(e|em|er)?$/.test(word);

const isOpen = (tokens: Token[], index: number) => tokens[index]?.open === true;
const wordAt = (tokens: Token[], index: number) => tokens[index]?.word ?? "";
/** The word of a token that continues a phrase, or "" if punctuation ends it before. */
const nextWord = (tokens: Token[], index: number) =>
  isOpen(tokens, index - 1) ? wordAt(tokens, index) : "";

const match = (found: Found, tokens: Token[], from: number, to: number): Match => ({
  ...found,
  from,
  to,
  end: tokens[to - 1]!.wordEnd,
});

const dateMatch = (tokens: Token[], from: number, to: number, value: DateValue) =>
  match({ kind: "date", value }, tokens, from, to);

/** A count of 1 to 999, in digits or as a word. */
function count(word: string): number | null {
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

function numericDate(tokens: Token[], index: number): Match | null {
  const token = tokens[index]!;
  const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(token.word);
  // The dot after the month belongs to the date: "24.12." but not "2.10".
  const dotted = /^(\d\d?)\.(\d\d?)\.(?:(\d{4})[.,;:!?]*|[,;:!?]*)$/.exec(token.lower);
  if (!iso && (!dotted || numberingWords.has(tokens[index - 1]?.lower ?? ""))) return null;
  const value = iso
    ? calendarDate(Number(iso[2]), Number(iso[3]), Number(iso[1]))
    : calendarDate(Number(dotted![2]), Number(dotted![1]), dotted![3] ? Number(dotted![3]) : null);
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
  if (token.capitalised && index > 0 && !(token.open && timeFollows(tokens, index + 1))) {
    return null;
  }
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

/** A weekday with or without "next": the first such day after today. */
function weekday(tokens: Token[], index: number): Match | null {
  const hasNext = nextWords.has(wordAt(tokens, index)) && isOpen(tokens, index);
  const at = hasNext ? index + 1 : index;
  const wanted = weekdayNames.get(wordAt(tokens, at));
  const before = tokens[at - 1];
  if (wanted === undefined || (before?.open && pastWords.has(before.word))) return null;
  return dateMatch(tokens, index, at + 1, (today) => {
    let day = today + 1;
    while (weekdayOf(day) !== wanted) day += 1;
    return day;
  });
}

/** A date that is written with a day or a number, which "am" and "on" can introduce. */
const calendarPhrase = (tokens: Token[], index: number) =>
  tokens[index]
    ? (numericDate(tokens, index) ?? namedDate(tokens, index) ?? weekday(tokens, index))
    : null;

export function dateAt(tokens: Token[], index: number): Match | null {
  return tokens[index] ? (dayWord(tokens, index) ?? calendarPhrase(tokens, index)) : null;
}

const minutes = (hour: number, minute: number) => hour * 60 + minute;
/** For spoken hours without "Uhr", am or pm: 1 to 6 are in the afternoon. */
const spokenHour = (hour: number) => (hour >= 1 && hour <= 6 ? hour + 12 : hour);

const timeMatch = (tokens: Token[], from: number, to: number, value: number) =>
  match({ kind: "time", value }, tokens, from, to);

/** An hour from 1 to 12, in digits or as a word. */
function clockHour(word: string): number | null {
  if (word === "eins") return 13;
  const hour = /^(1[0-2]|[1-9])$/.test(word) ? Number(word) : numberWords.get(word);
  return hour === undefined || isArticle(word) ? null : spokenHour(hour);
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
  return hour === null ? null : timeMatch(tokens, index, at + 1, (hour % 24) * 60 + offset);
}

/** "14 Uhr", "14:30", "14.30 Uhr", "2pm", "2:30 p.m." and "noon". */
function clockTime(tokens: Token[], index: number, introduced: boolean): Match | null {
  const token = tokens[index]!;
  if (token.word === "noon" || token.word === "mittags") {
    return timeMatch(tokens, index, index + 1, minutes(12, 0));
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
    const atEnd = index + 2 === tokens.length;
    if (following === "a.m" || separator === ":" || introduced || atEnd) {
      half = "a";
      to += 1;
    }
  }
  if (half) {
    if (hour < 1 || hour > 12) return null;
    return timeMatch(tokens, index, to, minutes((hour % 12) + (half === "p" ? 12 : 0), minute));
  }
  if (hour > 23) return null;
  if (following === "uhr") return timeMatch(tokens, index, index + 2, minutes(hour, minute));
  if (separator === ":") return timeMatch(tokens, index, index + 1, minutes(hour, minute));
  if (separator === "." && introduced) {
    return timeMatch(tokens, index, index + 1, minutes(hour, minute));
  }
  return null;
}

/** A time without a connecting word. A bare number is never one. */
function timeAt(tokens: Token[], index: number, introduced = false): Match | null {
  return tokens[index]
    ? (spokenTime(tokens, index) ?? clockTime(tokens, index, introduced))
    : null;
}

function timeFollows(tokens: Token[], index: number): boolean {
  const word = wordAt(tokens, index);
  const introduced = (word === "um" || word === "at") && isOpen(tokens, index);
  return timeAt(tokens, introduced ? index + 1 : index, introduced) !== null;
}

/**
 * The hour of "at 9" and "um 9". Only where no noun can follow, so that
 * "um 5 Prozent erhöhen" stays as it is.
 */
function bareHour(tokens: Token[], index: number): Match | null {
  const token = tokens[index];
  if (!token || !/^(1?\d|2[0-3])$/.test(token.word)) return null;
  const next = tokens[index + 1];
  const complete =
    !next ||
    !token.open ||
    /^[#@!]/.test(next.lower) ||
    followsBareHour.has(next.word) ||
    dateAt(tokens, index + 1) !== null ||
    repeatAt(tokens, index + 1) !== null;
  return complete
    ? timeMatch(tokens, index, index + 1, minutes(spokenHour(Number(token.word)), 0))
    : null;
}

const repeatMatch = (
  tokens: Token[],
  from: number,
  to: number,
  unit: Unit,
  interval = 1,
  weekdays: number[] = [],
) =>
  match(
    { kind: "repeat", value: { frequency: frequencies[unit], interval, weekdays } },
    tokens,
    from,
    to,
  );

/** "Montag", "Montag und Donnerstag", "Monday, Wednesday and Friday". */
function weekdayList(tokens: Token[], start: number): { weekdays: number[]; to: number } | null {
  const first = weekdayNames.get(wordAt(tokens, start));
  if (first === undefined) return null;
  const weekdays = new Set([first]);
  let to = start + 1;
  // Each round adds a day or ends, and a week has seven.
  for (let round = 0; round < 6; round += 1) {
    const last = tokens[to - 1]!;
    const joined = last.open && (wordAt(tokens, to) === "und" || wordAt(tokens, to) === "and");
    if (!joined && last.lower !== `${last.word},`) break;
    const at = joined ? to + 1 : to;
    const day = weekdayNames.get(wordAt(tokens, at));
    if (day === undefined || (joined && !isOpen(tokens, to))) break;
    weekdays.add(day);
    to = at + 1;
  }
  return { weekdays: [...weekdays].sort(), to };
}

export function repeatAt(tokens: Token[], index: number): Match | null {
  const token = tokens[index];
  if (!token) return null;
  const adverb =
    germanAdverbs.get(token.word) ??
    (token.capitalised ? undefined : englishAdverbs.get(token.word));
  if (adverb) return repeatMatch(tokens, index, index + 1, adverb);
  if (token.word === "werktags") {
    return repeatMatch(tokens, index, index + 1, "week", 1, [...workdays]);
  }
  if (!every.has(token.word)) return null;

  let at = index + 1;
  let word = nextWord(tokens, at);
  let interval = 1;
  if (second.has(word)) {
    interval = 2;
    at += 1;
    word = nextWord(tokens, at);
  } else if (count(word) !== null && !isArticle(word)) {
    interval = count(word)!;
    at += 1;
    word = nextWord(tokens, at);
  }
  // "alle" needs a number: "alle Tage" is not a rule.
  if (token.word === "alle" && interval === 1) return null;

  if (word === "werktag" || word === "weekday" || word === "weekdays") {
    return interval === 1 ? repeatMatch(tokens, index, at + 1, "week", 1, [...workdays]) : null;
  }
  const unit = units.get(word);
  if (unit) return repeatMatch(tokens, index, at + 1, unit, interval);
  const list = token.word === "alle" ? null : weekdayList(tokens, at);
  return list && repeatMatch(tokens, index, list.to, "week", interval, list.weekdays);
}

/** Letters, digits, "_", "-" and "/", with at least one letter. */
function nameOf(token: Token, max: number): string | null {
  const name = token.word.slice(1);
  if (!/^[\p{L}\p{M}\p{N}_/-]+$/u.test(name) || !/\p{L}/u.test(name)) return null;
  // With the capitals as written.
  const written = token.original.slice(1);
  return written.length <= max ? written : null;
}

function marked(tokens: Token[], index: number): Match | null {
  const token = tokens[index]!;
  const one = (found: Found) => match(found, tokens, index, index + 1);
  if (token.quotedProject !== null) {
    const name = token.quotedProject.normalize("NFC").replace(/\s+/g, " ").trim();
    return name && !name.includes("\0") && name.length <= maxLength.projectName
      ? one({ kind: "project", value: name })
      : null;
  }
  const priority = priorities.get(token.word);
  if (priority) return one({ kind: "priority", value: priority });
  if (token.word.startsWith("#")) {
    const name = nameOf(token, maxLength.tagName);
    return name === null ? null : one({ kind: "tag", value: name });
  }
  if (token.word.startsWith("@")) {
    const name = nameOf(token, maxLength.projectName);
    return name === null ? null : one({ kind: "project", value: name });
  }
  return null;
}

/**
 * The phrase that starts at a token. `match.from` is later than `index` when the
 * token is a connecting word that belongs to the phrase.
 */
export function phraseAt(tokens: Token[], index: number): Match | null {
  const token = tokens[index]!;
  if (token.open && (token.word === "am" || token.word === "on")) {
    const date = calendarPhrase(tokens, index + 1);
    if (date) return date;
  }
  if (token.open && (token.word === "um" || token.word === "at")) {
    const time = timeAt(tokens, index + 1, true) ?? bareHour(tokens, index + 1);
    if (time) return time;
  }
  return (
    marked(tokens, index) ??
    repeatAt(tokens, index) ??
    dateAt(tokens, index) ??
    timeAt(tokens, index)
  );
}
