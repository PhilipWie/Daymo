// The German and English phrases. A matcher looks at a bounded number of tokens
// from one position, so that the whole text is read in linear time. No regular
// expression here can backtrack badly: each runs on a single token.

import { calendarPhrase, dateAt, undottedDate } from "./dates";
import { marked } from "./marked";
import { after, type Match, type Skip } from "./matches";
import { dayPeriodAt, timePeriodAt } from "./periods";
import { monthDayAt, ordinalWeekdayAt, repeatAt } from "./repeats";
import { timeAt, type Dots } from "./times";
import type { Token } from "./tokens";
import {
  amountWords,
  isOpen,
  nextWord,
  rangeWords,
  set,
  weekdayPlurals,
  wordAt,
} from "./words";

/** After these, a date says what the task is about and not when it is due. */
const contentWords = set("für fuer for über ueber about vom von from of thema topic wegen regarding");
const articles = set("der die das den dem des ein eine einen einem einer the a an");
/** Words before a deadline. They can follow each other, as in "bis spätestens zum". */
const deadlineWords = set("bis by until till due vor before spätestens spaetestens");
const followsDeadline = set("zum spätestens spaetestens am on um at by bis");
const startWords = set("ab from starting");
/** After these, "15.10" can be a date, as German writes it. */
const germanDeadlineWords = set("bis vor spätestens spaetestens");
const rangeStarts = set("von vom from zwischen between um at ab am on");
const listWords = set("und and oder or & +");
const followsBareHour = set("with mit");
/** After "am" or "zum": only dates that are written with a day or a number. */
const dateConnectors = set("am on zum");
/** Before a time that is written in full. */
const timeConnectors = set("ab from gegen around");

const isConnector = (tokens: Token[], index: number, words: Set<string>) =>
  isOpen(tokens, index) && words.has(wordAt(tokens, index));

/** Whether a day or a part of a day stands before "um" at `index`. */
function followsDay(tokens: Token[], index: number): boolean {
  if (!isOpen(tokens, index - 1)) return false;
  const word = wordAt(tokens, index - 1);
  return dayPeriodAt(tokens, index - 1) !== null || dateAt(tokens, index - 1)?.to === index ||
    weekdayPlurals.has(word);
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
    // "morgen um 9 Zahnarzt": after a day, the number is an hour.
    (followsDay(tokens, index - 1) && !amountWords.has(next.word)) ||
    timePeriodAt(tokens, index + 1) !== null ||
    dateAt(tokens, index + 1) !== null ||
    repeatAt(tokens, index + 1) !== null;
  if (!complete) return null;
  const value = { hour: Number(token.word), offset: 0, exact: false, spoken: true };
  return { kind: "time", value, from: index, to: index + 1, end: token.wordEnd };
}

/** A time that "um" or "at" introduces. */
const introducedTime = (tokens: Token[], index: number) =>
  timeAt(tokens, index, true) ?? bareHour(tokens, index);

type Element = { to: number; isTime: boolean };

/** One end of a range or one item of a list of times. */
function timeElement(tokens: Token[], index: number): Element | null {
  const at = isConnector(tokens, index, rangeStarts) ? index + 1 : index;
  const time = timeAt(tokens, at, true);
  if (time) return { to: time.to, isTime: true };
  return /^([01]?\d|2[0-4])$/.test(wordAt(tokens, at)) ? { to: at + 1, isTime: false } : null;
}

/**
 * "um 8 und 20 Uhr", "von 14 bis 16 Uhr": several times are too much for one
 * task, so none of them counts.
 */
function timesAt(tokens: Token[], index: number): Skip | null {
  let last = timeElement(tokens, index);
  if (!last) return null;
  const introduced = isConnector(tokens, index, rangeStarts);
  const first = last;
  let found: Skip | null = null;
  // Bounded, so that a long list stays linear.
  for (let round = 0; round < 8; round += 1) {
    const before: Token = tokens[last.to - 1]!;
    const joiner = tokens[last.to]?.lower ?? "";
    const range = before.open && rangeWords.has(joiner);
    const list = before.open && listWords.has(joiner);
    const comma = introduced && before.lower === `${before.word},`;
    if (!(range || list ? isOpen(tokens, last.to) : comma)) break;
    last = timeElement(tokens, range || list ? last.to + 1 : last.to);
    if (!last) break;
    if (last.isTime || (first.isTime && range)) found = { kind: "skip", to: last.to };
  }
  return found;
}

const dayAndMonth =
  /^(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])(\.(\d\d|\d{4})?)?[,;:!?]*$/;

/**
 * "24.12 bis 31.12", "von 1.3 bis Freitag": a range with a date that lacks its
 * last dot. Without this, its end would be read as a deadline.
 */
function numberRangeAt(tokens: Token[], index: number): Skip | null {
  const starts = isConnector(tokens, index, set("von vom from"));
  const at = starts || isConnector(tokens, index, rangeStarts) ? index + 1 : index;
  const first = tokens[at];
  const joiner = tokens[at + 1];
  if (!first || !dayAndMonth.test(first.lower) || !joiner) return null;
  // "24.12." ends with a dot but goes on.
  if (!(first.open || /\d\.$/.test(first.lower))) return null;
  if (!rangeWords.has(joiner.lower) || !joiner.open) return null;
  let end = at + 2;
  if (wordAt(tokens, end) === "zum") end += 1;
  if (dayAndMonth.test(tokens[end]?.lower ?? "")) return { kind: "skip", to: end + 1 };
  const date = starts ? dateAt(tokens, end) : null;
  return date ? { kind: "skip", to: after(date) } : null;
}

type DateElement = { to: number; isDate: boolean };

function dateElement(tokens: Token[], index: number): DateElement | null {
  const at = isConnector(tokens, index, rangeStarts) ? index + 1 : index;
  const date = dateAt(tokens, at);
  if (date) return { to: after(date), isDate: true };
  // The "24." of "vom 24. bis 26.12." and the "3" of "3 to 5 May".
  return /^([0-3]?\d)(\.|st|nd|rd|th)?$/.test(tokens[at]?.lower ?? "")
    ? { to: at + 1, isDate: false }
    : null;
}

/**
 * "von Montag bis Freitag", "morgen und übermorgen": half of a range or one of
 * several days is not a due date.
 */
function datesAt(tokens: Token[], index: number): Skip | null {
  let last = dateElement(tokens, index);
  if (!last) return null;
  const first = last;
  let found: Skip | null = null;
  // Bounded, so that a long list stays linear.
  for (let round = 0; round < 8; round += 1) {
    const before: Token = tokens[last.to - 1]!;
    const joiner = tokens[last.to]?.lower ?? "";
    // "24." ends with a dot but goes on.
    const open = before.open || /\d\.$/.test(before.lower);
    const range = open && rangeWords.has(joiner);
    const list = open && listWords.has(joiner);
    const comma = before.lower === `${before.word},`;
    if (!(range || list ? isOpen(tokens, last.to) : comma)) break;
    let at = range || list ? last.to + 1 : last.to;
    if (range && wordAt(tokens, at) === "zum") at += 1;
    const next = dateElement(tokens, at);
    if (next?.isDate) {
      // A bare number counts only as the start of a range of calendar dates.
      const bare = !first.isDate && !(range && /^\d/.test(tokens[at]?.lower ?? ""));
      if (!bare && (range || list || found)) found = { kind: "skip", to: next.to };
      else if (bare) break;
    } else if (next && range && first.isDate) {
      // "Dec 24 to 26".
      found = { kind: "skip", to: next.to };
    } else if (!(next && comma)) break;
    last = next;
  }
  return found;
}

/** Whether the words before say that a date here is the subject of the task. */
function isContent(tokens: Token[], index: number): boolean {
  let at = index - 1;
  for (let round = 0; round < 2 && isConnector(tokens, at, articles); round += 1) at -= 1;
  return isConnector(tokens, at, contentWords);
}

/** Skips a date that is content, together with its time. */
function contentAt(tokens: Token[], index: number): Skip | null {
  if (!isContent(tokens, index)) return null;
  const at = isConnector(tokens, index, set("am on")) ? index + 1 : index;
  const date = dateAt(tokens, at) ?? (weekdayPlurals.has(wordAt(tokens, at)) ? repeatAt(tokens, at) : null);
  if (!date) return null;
  let to = after(date);
  const connector = wordAt(tokens, to);
  const time =
    connector === "um" || connector === "at"
      ? introducedTime(tokens, to + 1)
      : timeAt(tokens, to);
  if (time) to = time.to;
  return { kind: "skip", to };
}

/** "bis Freitag", "bis zum 24.12.", "by 5pm". */
function deadlineAt(tokens: Token[], index: number): Match | null {
  if (!isConnector(tokens, index, deadlineWords)) return null;
  let at = index + 1;
  for (let round = 0; round < 3 && isConnector(tokens, at, followsDeadline); round += 1) at += 1;
  const connector = wordAt(tokens, at - 1);
  const date = dateAt(tokens, at);
  if (date) return date;
  if (connector === "um" || connector === "at") return introducedTime(tokens, at);
  // "by 1.5 million" is neither a date nor a time.
  const german = germanDeadlineWords.has(wordAt(tokens, index));
  return (
    timeAt(tokens, at, true, german ? "unlessDate" : "none") ??
    (german ? undottedDate(tokens, at) : null)
  );
}

function connectedAt(tokens: Token[], index: number, repeats: boolean): Match | null {
  const deadline = deadlineAt(tokens, index);
  if (deadline) return deadline;
  if (!isOpen(tokens, index)) return null;
  const word = wordAt(tokens, index);
  if (dateConnectors.has(word)) {
    const date = calendarPhrase(tokens, index + 1);
    if (date) return date;
    if (weekdayPlurals.has(wordAt(tokens, index + 1))) return repeatAt(tokens, index + 1);
  }
  if (word === "um" || word === "at") return introducedTime(tokens, index + 1);
  if (timeConnectors.has(word)) {
    // "ab 15.10" is neither: only a repetition makes "ab" begin with a date.
    const dots: Dots = word === "ab" ? "unlessDate" : startWords.has(word) ? "none" : "time";
    const time = timeAt(tokens, index + 1, true, dots);
    if (time) return time;
  }
  if (word === "im" && /^(monat|month)$/.test(nextWord(tokens, index + 2))) {
    return calendarPhrase(tokens, index + 1);
  }
  // Where a repetition begins.
  if (!repeats || !startWords.has(word)) return null;
  return dateAt(tokens, index + 1) ?? (word === "ab" ? undottedDate(tokens, index + 1) : null);
}

/**
 * What starts at a token. `match.from` is later than `index` when the token is a
 * connecting word that belongs to the phrase. `repeats` says whether the text
 * has a repetition.
 */
export function phraseAt(tokens: Token[], index: number, repeats: boolean): Match | Skip | null {
  return (
    ordinalWeekdayAt(tokens, index) ??
    monthDayAt(tokens, index) ??
    numberRangeAt(tokens, index) ??
    datesAt(tokens, index) ??
    contentAt(tokens, index) ??
    timesAt(tokens, index) ??
    // Before "from", which also introduces content.
    connectedAt(tokens, index, repeats) ??
    marked(tokens, index) ??
    repeatAt(tokens, index) ??
    dateAt(tokens, index) ??
    timeAt(tokens, index)
  );
}
