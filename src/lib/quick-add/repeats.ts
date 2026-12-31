// Repetitions.

import { count, units, type Unit, compoundWeekday } from "./dates";
import { match, withPeriod, type Match, type Skip } from "./matches";
import { dayPeriodAt, periodNoun, type PeriodName } from "./periods";
import type { Repetition } from "./recurrence";
import type { Token } from "./tokens";
import {
  isArticle,
  isOpen,
  nextWord,
  rangeWords,
  set,
  table,
  weekdayNames,
  weekdayPlurals,
  wordAt,
} from "./words";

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

/** "1." or "1st", also with punctuation after it. */
function monthDay(token: Token | undefined): number | null {
  const parsed = /^([1-9]|[12]\d|3[01])(?:\.|st|nd|rd|th)[,;:!?.]*$/.exec(token?.lower ?? "");
  return parsed ? Number(parsed[1]) : null;
}

/** Whether a day of the month is followed by nothing that ends the phrase. */
const goesOn = (token: Token) => /(\.|\d(st|nd|rd|th))$/.test(token.lower);

/** The number of tokens of the first of these phrases that stands at `index`. */
function sequence(tokens: Token[], index: number, phrases: string[]): number {
  for (const phrase of phrases) {
    const words = phrase.split(" ");
    const found = words.every((word, offset) =>
      offset === 0 ? wordAt(tokens, index) === word : nextWord(tokens, index + offset) === word,
    );
    if (found) return words.length;
  }
  return 0;
}

const monthly = [
  "jeden monat",
  "jedes monats",
  "eines jeden monats",
  "jeden monats",
  "monatlich",
  "monthly",
  "every month",
  "each month",
  "of every month",
  "of each month",
];
const ofTheMonth = ["im monat", "des monats", "of the month", "of every month", "of each month"];

const monthDayRepetition = (day: number, interval = 1): Repetition => ({
  frequency: "MONTHLY",
  interval,
  weekdays: [],
  monthDay: day,
});

/** "am 1. jeden Monat", "jeden 1. im Monat", "on the 1st of every month". */
export function monthDayAt(tokens: Token[], index: number): Match | null {
  let at = index;
  const first = wordAt(tokens, at);
  const eachTime = first === "jeden" || first === "every" || first === "each";
  if (eachTime) {
    if (!isOpen(tokens, at)) return null;
    at += 1;
  } else {
    if ((first === "am" || first === "on") && isOpen(tokens, at)) at += 1;
    if (wordAt(tokens, at) === "the" && isOpen(tokens, at)) at += 1;
  }
  const token = tokens[at];
  const day = monthDay(token);
  if (!token || day === null || !goesOn(token)) return null;
  const tail = sequence(tokens, at + 1, eachTime ? ofTheMonth : monthly);
  return tail === 0
    ? null
    : match({ kind: "repeat", value: monthDayRepetition(day) }, tokens, index, at + 1 + tail);
}

const ordinal =
  /^(erste[nrs]?|dritte[nrs]?|vierte[nrs]?|fünfte[nrs]?|(vor)?letzte[nrs]?|first|third|fourth|fifth|last|[13-5]\.|1st|3rd|[45]th)$/;
/** These mean "every other" unless a month is named: "jeden zweiten Montag". */
const otherOrdinal = /^(zweite[nrs]?|second|2\.|2nd)$/;

const beforeOrdinal = set("am on the dem den");

/**
 * "jeden ersten Montag im Monat", "every first Monday": a weekday by its place in
 * the month, which no rule here can say. Nothing in it is recognised, also not
 * the weekday.
 */
export function ordinalWeekdayAt(tokens: Token[], index: number): Skip | null {
  // "jeden Monat am ersten Montag", "every month on the first Monday".
  const lead = sequence(tokens, index, monthly);
  const counted = lead === 0 && every.has(wordAt(tokens, index)) && isOpen(tokens, index);
  let at = index + (lead || (counted ? 1 : 0));
  if (lead > 0) {
    while (isOpen(tokens, at - 1) && beforeOrdinal.has(wordAt(tokens, at))) at += 1;
    if (!isOpen(tokens, at - 1)) return null;
  }
  const written = tokens[at]?.lower ?? "";
  const other = otherOrdinal.test(written);
  if (!other && !ordinal.test(written)) return null;
  const word = wordAt(tokens, at + 1);
  const first = weekdayNames.get(word) ?? weekdayPlurals.get(word);
  if (first === undefined) return null;
  const { to } = weekdayList(tokens, at + 1, first);
  const tail = isOpen(tokens, to - 1) ? sequence(tokens, to, [...monthly, ...ofTheMonth]) : 0;
  // Without "jeden", only a month makes it a rule: "last Monday" is a day.
  if (lead === 0 && tail === 0 && (!counted || other)) return null;
  return { kind: "skip", to: to + tail };
}

type RepeatMatch = Match & { kind: "repeat" };

/** "alle 2 Wochen montags", "weekly on Friday". */
function daysAfterWeekly(tokens: Token[], found: RepeatMatch): RepeatMatch {
  let at = found.to;
  const connector = nextWord(tokens, at);
  if (connector === "am" || connector === "on") at += 1;
  const word = nextWord(tokens, at);
  const first = weekdayNames.get(word) ?? weekdayPlurals.get(word);
  if (first === undefined) return found;
  const { weekdays, to } = weekdayList(tokens, at, first);
  const value = { ...found.value, weekdays };
  return match({ kind: "repeat", value }, tokens, found.from, to) as RepeatMatch;
}

/** "monatlich am 1.", "every month on the 15th". */
function dayAfterMonthly(tokens: Token[], found: RepeatMatch): RepeatMatch {
  let at = found.to;
  const connector = nextWord(tokens, at);
  if (connector !== "am" && connector !== "zum" && connector !== "on") return found;
  at += 1;
  if (nextWord(tokens, at) === "the") at += 1;
  const day = isOpen(tokens, at - 1) ? monthDay(tokens[at]) : null;
  if (day === null) return found;
  const value = monthDayRepetition(day, found.value.interval);
  return match({ kind: "repeat", value }, tokens, found.from, at + 1) as RepeatMatch;
}

function repeatMatch(
  tokens: Token[],
  from: number,
  to: number,
  unit: Unit,
  interval = 1,
  weekdays: number[] = [],
  integral?: PeriodName,
): Match {
  const value: Repetition = { frequency: frequencies[unit], interval, weekdays };
  const found = match({ kind: "repeat", value }, tokens, from, to);
  if (integral) return { ...found, period: { name: integral, own: null } };
  let rule = found as RepeatMatch;
  if (unit === "month") rule = dayAfterMonthly(tokens, rule);
  if (unit === "week" && weekdays.length === 0) rule = daysAfterWeekly(tokens, rule);
  const after = isOpen(tokens, rule.to - 1) ? dayPeriodAt(tokens, rule.to) : null;
  return withPeriod(rule, tokens, after);
}

/** "Montag und Donnerstag", "montags bis freitags", "Monday, Wednesday and Friday". */
function weekdayList(
  tokens: Token[],
  start: number,
  first: number,
): { weekdays: number[]; to: number } {
  const dayOf = (index: number) =>
    weekdayNames.get(wordAt(tokens, index)) ?? weekdayPlurals.get(wordAt(tokens, index));
  const weekdays = new Set([first]);
  let to = start + 1;
  // Each round adds a day or ends, and a week has seven.
  for (let round = 0; round < 6; round += 1) {
    const last = tokens[to - 1]!;
    const word = wordAt(tokens, to);
    const range = last.open && rangeWords.has(tokens[to]?.lower ?? "") && weekdays.size === 1;
    const joined = last.open && (word === "und" || word === "and" || range);
    if (!joined && last.lower !== `${last.word},`) break;
    const at = joined ? to + 1 : to;
    const day = dayOf(at);
    if (day === undefined || (joined && !isOpen(tokens, to))) break;
    if (range) {
      for (let next = first; next !== day; next = (next + 1) % 7) weekdays.add(next);
    }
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
  const plural = weekdayPlurals.get(token.word);
  if (plural !== undefined) {
    const list = weekdayList(tokens, index, plural);
    return repeatMatch(tokens, index, list.to, "week", 1, list.weekdays);
  }
  const compound = compoundWeekday(token.word);
  if (compound?.plural) {
    const { weekday, period } = compound;
    return repeatMatch(tokens, index, index + 1, "week", 1, [weekday], period);
  }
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
    // "jeden 2. Tag": the dot of the number does not end the phrase.
    const ordinal = /^\d+\.$/.test(tokens[at]!.lower);
    at += 1;
    word = ordinal ? wordAt(tokens, at) : nextWord(tokens, at);
  }
  // "alle" needs a number: "alle Tage" is not a rule.
  if (token.word === "alle" && interval === 1) return null;

  if (word === "werktag" || word === "weekday" || word === "weekdays") {
    return interval === 1 ? repeatMatch(tokens, index, at + 1, "week", 1, [...workdays]) : null;
  }
  const unit = units.get(word);
  if (unit) return repeatMatch(tokens, index, at + 1, unit, interval);
  if (token.word === "alle") return null;
  // "jeden Abend", "every morning".
  const period = periodNoun(word);
  if (period) return repeatMatch(tokens, index, at + 1, "day", interval, [], period);
  const day = compoundWeekday(word);
  if (day) return repeatMatch(tokens, index, at + 1, "week", interval, [day.weekday], day.period);
  const first = weekdayNames.get(word) ?? weekdayPlurals.get(word);
  if (first === undefined) return null;
  const list = weekdayList(tokens, at, first);
  return repeatMatch(tokens, index, list.to, "week", interval, list.weekdays);
}

