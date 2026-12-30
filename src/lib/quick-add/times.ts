// Times of day.

import { match, type Match, type TimeValue } from "./matches";
import { timeAdverbs, timePeriodAt, type PeriodName } from "./periods";
import type { Token } from "./tokens";
import { isArticle, isOpen, nextWord, numberWords, wordAt } from "./words";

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

/** "14 Uhr", "14:30", "14.30 Uhr", "2pm", "2:30 p.m." and "noon". */
function clockTime(tokens: Token[], index: number, introduced: boolean): Match | null {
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
    const atEnd = index + 2 === tokens.length;
    if (following === "a.m" || separator === ":" || introduced || atEnd) {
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
  if (separator === ":" || (separator === "." && introduced)) {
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
 * that such a word stands before it.
 */
export function timeAt(tokens: Token[], index: number, introduced = false): Match | null {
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
    clockTime(tokens, index, introduced) ??
    hourWithPeriod(tokens, index, introduced);
  return found && withSuffix(tokens, found);
}

/** Whether a time starts here, with or without "um" or "at". */
export function timeFollows(tokens: Token[], index: number): boolean {
  const word = wordAt(tokens, index);
  const introduced = (word === "um" || word === "at") && isOpen(tokens, index);
  return timeAt(tokens, introduced ? index + 1 : index, introduced) !== null;
}
