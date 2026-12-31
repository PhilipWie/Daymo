// The parser of quick add (M-TASK-04). It is a pure function: the caller passes
// the current instant and the time zone. German and English are always
// recognised together. When in doubt it recognises too little.
//
// Rules that decide in doubt:
// - A deadline word belongs to the date or time: "bis Freitag", "by 5pm".
// - A date after "für", "for", "über", "about", "vom", "from" and the like says
//   what the task is about, so it is not recognised.
// - Ranges and lists of times or dates ("14 bis 16 Uhr", "um 8 und 20 Uhr") are
//   too much for one task, so nothing in them is recognised.
// - "nächste Woche" is the Monday of next week, "next month" the first of it.
// - "8 Uhr abends" is 20:00. Words that contradict the number leave it as written.
//   "12" in the evening is midnight, the start of the next day.
// - "heute Nacht um 2" is the coming 02:00: today if it is earlier than that.
//   Midnight after an evening cannot repeat, so there its time is not read.
// - A day with a part of the day gets a time: morning 09:00, noon 12:00,
//   afternoon 15:00, evening 19:00. An explicit time wins. The default time is a
//   part of its own, with an empty range if one word says both ("Freitagabend",
//   "tonight"). Removing it keeps the day. Removing the day removes it too.
// - "jeden 1. im Monat" is BYMONTHDAY, which skips months that lack the day.
// - One date, time, repetition, project and priority count. If there are several,
//   the last one does and the others stay in the title. Every tag counts.
// - A date without a year is the next one that is not in the past. "24.12.27" is
//   in 2027, but "1.2.10" and "10.11.12" stay: a two-digit year never names a
//   day that is over.
// - After "bis", "vor" and "spätestens", "15.10" without "um" or "Uhr" is
//   15 October, and after "ab" only with a repetition. "15.00", "15.15", "15.30"
//   and "15.45" there are times, unless an amount follows. Other numbers, such
//   as "2.50", are not read. After "by" or "from", neither is read.
// - A weekday directly before its date belongs to it: "Montag, 4. Januar". If the
//   two name different days, the weekday stays in the title.
// - A weekday by its place in the month, as in "jeden ersten Montag", cannot be
//   repeated here, so nothing in it is recognised. "jeden zweiten Montag" without
//   a month is every other week.
// - "9 am" is a time before an English day or a month, a tag, punctuation or the
//   end, and after an English day. "2 am Bahnhof" and "9 am Montag" are not.
// - A weekday, with or without "next" or "nächsten", is the first such day after
//   today, so on a Monday "Monday" is in a week.
// - A time without a date is today, or tomorrow if it has passed on the clock of
//   the time zone. No instant is calculated, so a time that a daylight saving
//   change skips or repeats is returned as written.
// - "14 Uhr", "14:30" and "2pm" are read as written. In "at 3", "um 3",
//   "halb drei" or "quarter past 3" the hours 1 to 6 are in the afternoon.
// - "in 1 month" on 31 January is the last day of February.
// - Dates with slashes are not recognised: 3/4 is March in one country, April in
//   another and three quarters in a recipe.
// - A bare number is never a date, and a time only after "um" or "at" or before
//   "in the evening". Weekdays are not abbreviated.
// - A repetition starts on the given date, or today, on the first day that its
//   rule allows. A weekly "Monday" rule can start today.
//
// Removing a part: each part carries a `removal`, which names it by kind, by its
// words and by how many equal phrases stand before it. Positions would move with
// every key press before the part, these do not: text typed after the part, or
// other text before it, keeps the removal. It ends when the words of the part
// are gone from the text (see `remainingRemovals`), and it moves to the new phrase if the same words are typed before it.
// Which phrase counts is decided before removals, so removing one never brings
// another into effect.

import { maxLength, maxTagsPerTask } from "../task-input";
import type { TaskPriority } from "../task-values";
import { formatDay, wallClock, weekdayOf, type WallClock } from "./calendar";
import { after, type Match, type TimeValue } from "./matches";
import { defaultHours, type PeriodName } from "./periods";
import { phraseAt } from "./phrases";
import { firstOccurrence, toRule, type Repetition } from "./recurrence";
import { repeatAt } from "./repeats";
import { tokenize, type Token } from "./tokens";
import { isOpen, weekdayNames, wordAt } from "./words";

export type QuickAddKind = Match["kind"];

export type QuickAddRemoval = {
  kind: QuickAddKind;
  /** The words of the part without a connecting word, in lower case. */
  phrase: string;
  /** How many equal phrases of this kind stand before it. */
  occurrence: number;
};

export type QuickAddPart = {
  /**
   * The range in the original text, as `text.slice(start, end)` takes it. Empty
   * for a default time that has no words of its own.
   */
  start: number;
  end: number;
  text: string;
  removal: QuickAddRemoval;
} & (
  | { kind: "date"; value: string }
  | { kind: "time"; value: string }
  | { kind: "repeat"; value: string }
  | { kind: "tag"; value: string }
  | { kind: "project"; value: string }
  | { kind: "priority"; value: TaskPriority }
);

export type QuickAddInput = {
  text: string;
  now: Date;
  /** An IANA time zone. An unknown one throws a `RangeError`. */
  timeZone: string;
  removed?: readonly QuickAddRemoval[];
};

export type QuickAddResult = {
  /** Empty only if the text has nothing but white space. */
  title: string;
  /** What does not fit into the title. Empty unless the text is very long. */
  titleOverflow: string;
  /** `YYYY-MM-DD`. Also set by a time or a repetition without a date. */
  dueDate: string | null;
  /** `HH:MM`. */
  dueTime: string | null;
  /** An RFC 5545 rule without DTSTART. The first date is `dueDate`. */
  recurrenceRule: string | null;
  priority: TaskPriority;
  tags: string[];
  project: string | null;
  /** In the order of the text. Their ranges do not overlap. */
  parts: QuickAddPart[];
};

type Candidate = Match & {
  start: number;
  removal: QuickAddRemoval;
  /** For a default time: the day that it belongs to. */
  owner?: Candidate;
  /** For a date: the day after it, as long as the time counts. */
  nextDay?: boolean;
};

type Found = Match & { start: number };

/** Between a weekday and its date: "Montag, den 4. Januar". */
const beforeDate = new Set(["am", "on", "den", "dem", "the"]);

/** The one date of "Montag, 4. Januar", or `null` if these are two phrases. */
function weekdayWithDate(tokens: Token[], day: Found, date: Found, today: number): Found | null {
  if (day.kind !== "date" || date.kind !== "date" || day.period) return null;
  const weekday = weekdayNames.get(wordAt(tokens, day.to - 1));
  const last = tokens[day.to - 1]!;
  if (weekday === undefined || !(last.open || last.lower === `${last.word},`)) return null;
  for (let index = day.to; index < date.from; index += 1) {
    if (!beforeDate.has(wordAt(tokens, index)) || !isOpen(tokens, index)) return null;
  }
  const written = wordAt(tokens, date.from);
  // Only a date of the calendar: "Freitag, morgen" are two.
  if (!/\d/.test(written + wordAt(tokens, date.from + 1))) return null;
  if (weekdayOf(date.value(today)) !== weekday) return null;
  return { ...date, from: day.from, start: day.start };
}

function findMatches(tokens: Token[], today: number): Found[] {
  const matches: Found[] = [];
  const repeats = tokens.some((_, index) => repeatAt(tokens, index) !== null);

  for (let index = 0; index < tokens.length;) {
    const found = phraseAt(tokens, index, repeats);
    if (!found) {
      index += 1;
      continue;
    }
    const over = found.kind === "date" && found.upcoming && found.value(today) < today;
    if (found.kind !== "skip" && !over) {
      const next = { ...found, start: tokens[index]!.start };
      const before = matches.at(-1);
      const merged = before && weekdayWithDate(tokens, before, next, today);
      if (merged) matches[matches.length - 1] = merged;
      else matches.push(next);
    }
    index = after(found);
  }
  return matches;
}

function findCandidates(tokens: Token[], today: number): Candidate[] {
  const seen = new Map<string, number>();
  const removalFor = (kind: QuickAddKind, from: number, to: number): QuickAddRemoval => {
    const phrase = tokens
      .slice(from, to)
      .map((token) => token.word)
      .join(" ");
    const key = `${kind} ${phrase}`;
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    return { kind, phrase, occurrence };
  };
  return findMatches(tokens, today).map((found) => ({
    ...found,
    removal: removalFor(found.kind, found.from, found.to),
  }));
}

/** The candidates that count: the last of each kind, and all tags. */
function select(candidates: Candidate[]): Candidate[] {
  const last = new Map<QuickAddKind, Candidate>();
  for (const candidate of candidates) last.set(candidate.kind, candidate);
  const tags = new Set<string>();
  return candidates.filter((candidate) => {
    if (candidate.kind !== "tag") return last.get(candidate.kind) === candidate;
    const name = candidate.value.toLowerCase();
    if (!tags.has(name) && tags.size === maxTagsPerTask) return false;
    tags.add(name);
    return true;
  });
}

/** The hour that the number means in this part of the day. */
function hourIn(period: PeriodName, hour: number): number {
  if (period === "noon") return hour >= 1 && hour <= 3 ? hour + 12 : hour;
  if (period === "afternoon") return hour >= 1 && hour <= 8 ? hour + 12 : hour;
  if (period === "evening") {
    return hour === 12 ? 0 : hour >= 4 && hour <= 11 ? hour + 12 : hour;
  }
  if (period === "night") return hour === 12 ? 0 : hour >= 8 && hour <= 11 ? hour + 12 : hour;
  return hour;
}

/** Minutes since midnight. `day` is the part of the day that was said with the date. */
function minutesOf({ hour, offset, exact, spoken, period }: TimeValue, day?: PeriodName): number {
  const part = period ?? day;
  let full = hour;
  if (!exact && part) full = hourIn(part, hour);
  else if (spoken && hour >= 1 && hour <= 6) full = hour + 12;
  return (((full * 60 + offset) % 1440) + 1440) % 1440;
}

const todayPhrases = new Set(["heute", "today", "tonight"]);

/**
 * An explicit time, moved by the part of the day. The day moves on if the time
 * is after the midnight that ends it.
 */
function applyToTime(selected: Candidate[], clock: WallClock): Candidate[] {
  const time = selected.find((candidate) => candidate.kind === "time");
  if (time?.kind !== "time") return selected;
  const owner = selected.findLast((candidate) => candidate.period);
  const day = owner?.period?.name;
  const period = time.value.period ?? day;
  const minutes = minutesOf(time.value, day);
  const early = minutes < 6 * 60 && (period === "night" || period === "evening");
  // "tonight at 12" and "morgen Abend um 12" are the midnight after that evening.
  const { hour, exact } = time.value;
  const midnight = early && period === "evening" && (hour === 12 || (exact && hour === 0));
  const date = selected.find((candidate) => candidate.kind === "date");
  // "heute Nacht um 2" and "heute um 2 Uhr nachts" are the coming 02:00, which
  // at 00:30 is still today.
  const today = [owner, time.value.period ? date : undefined].some(
    (candidate) => candidate && todayPhrases.has(candidate.removal.phrase),
  );
  const passed = early && today && minutes * 60 < clock.seconds;
  // A rule has no way to say "the midnight after each Friday evening".
  const unsayable = midnight && selected.some((candidate) => candidate.kind === "repeat");

  return selected.flatMap((candidate) => {
    if (candidate === time) {
      if (unsayable) return [];
      const value = { ...time.value, hour: 0, offset: minutes, exact: true, period: undefined };
      return [{ ...time, value }];
    }
    // The words of the part of the day go with the date.
    const own = candidate === owner && owner.period?.own;
    const extended = own ? { ...candidate, end: own.end } : candidate;
    const moves = candidate === date && (midnight || passed);
    return [moves ? { ...extended, nextDay: true } : extended];
  });
}

/**
 * Applies the part of the day that was said with a date or a repetition: to the
 * explicit time, or else as a default time of its own.
 */
function applyPeriod(tokens: Token[], selected: Candidate[], clock: WallClock): Candidate[] {
  if (selected.some((candidate) => candidate.kind === "time")) {
    return applyToTime(selected, clock);
  }
  const owner = selected.findLast((candidate) => candidate.period);
  if (!owner?.period) return selected;
  const { name, own } = owner.period;
  const hours = defaultHours[name];
  if (hours === null) return selected;
  const words = own ?? { from: owner.from, to: owner.to, end: owner.end };
  const fallback: Candidate = {
    kind: "time",
    value: { hour: hours, offset: 0, exact: true, spoken: false },
    from: words.from,
    to: words.to,
    start: own ? tokens[own.from]!.start : owner.end,
    end: words.end,
    removal: {
      kind: "time",
      phrase: tokens
        .slice(words.from, words.to)
        .map((token) => token.word)
        .join(" "),
      occurrence: owner.removal.occurrence,
    },
    owner,
  };
  const at = selected.indexOf(owner) + 1;
  return [...selected.slice(0, at), fallback, ...selected.slice(at)];
}

const sameRemoval = (a: QuickAddRemoval, b: QuickAddRemoval) =>
  a.kind === b.kind && a.phrase === b.phrase && a.occurrence === b.occurrence;

const clean = (text: string) => text.replaceAll("\0", "").replace(/\s+/g, " ").trim();

/** The text without the parts, or the whole text if only punctuation would be left. */
function titleOf(text: string, parts: readonly { start: number; end: number }[]): string {
  const kept: string[] = [];
  let position = 0;
  for (const { start, end } of parts) {
    kept.push(text.slice(position, start));
    position = end;
    // Punctuation that is attached to a part goes with it.
    while (position < text.length && ",.;:".includes(text.charAt(position))) position += 1;
  }
  kept.push(text.slice(position));
  let title = clean(kept.join(" ")).replace(/ (?=[!?]+(?: |$))/g, "");
  // A comma that led to a removed part. A loop, because `/[ ,;:]+$/` is quadratic.
  let length = title.length;
  while (parts.length > 0 && length > 0 && " ,;:".includes(title.charAt(length - 1))) length -= 1;
  title = title.slice(0, length);
  return /[^ ,.;:!?–-]/.test(title) ? title : clean(text);
}

function cut(title: string): { title: string; titleOverflow: string } {
  if (title.length <= maxLength.title) return { title, titleOverflow: "" };
  let end = maxLength.title;
  // Do not split a surrogate pair.
  const code = title.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { title: title.slice(0, end).trim(), titleOverflow: title.slice(end).trim() };
}

const formatTime = (value: number) =>
  `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;

type Due = { day: number | null; time: number | null; repetition: Repetition | null };

function resolveDue(active: Candidate[], clock: WallClock): Due {
  let day: number | null = null;
  let time: number | null = null;
  let repetition: Repetition | null = null;
  for (const candidate of active) {
    if (candidate.kind === "date") day = candidate.value(clock.today);
    if (candidate.kind === "time") time = minutesOf(candidate.value);
    if (candidate.kind === "repeat") repetition = candidate.value;
  }
  if (day === null && (time !== null || repetition)) {
    const passed = time !== null && time * 60 < clock.seconds;
    day = clock.today + (passed ? 1 : 0);
  }
  if (day !== null && repetition) day = firstOccurrence(repetition, day);
  return { day, time, repetition };
}

export function parseQuickAdd(input: QuickAddInput): QuickAddResult {
  const { text, now, timeZone, removed = [] } = input;
  const clock = wallClock(now, timeZone);
  const tokens = tokenize(text);
  // Everything is decided before the removals, so that they change nothing else.
  const all = applyPeriod(tokens, select(findCandidates(tokens, clock.today)), clock);
  const isRemoved = (candidate: Candidate) =>
    removed.some((removal) => sameRemoval(removal, candidate.removal));
  const kept = all.filter(
    (candidate) => !isRemoved(candidate) && !(candidate.owner && isRemoved(candidate.owner)),
  );
  // Without the time, the date is the one that the remaining words name.
  const timed = kept.some((candidate) => candidate.kind === "time");
  const active = kept.map((candidate) => {
    if (candidate.kind !== "date" || !candidate.nextDay || !timed) return candidate;
    const { value } = candidate;
    return { ...candidate, value: (today: number) => value(today) + 1 };
  });
  const { day, time, repetition } = resolveDue(active, clock);
  const dueDate = day === null ? null : formatDay(day);
  const dueTime = time === null ? null : formatTime(time);
  const recurrenceRule = repetition && toRule(repetition);

  const result: QuickAddResult = {
    ...cut(titleOf(text, active)),
    dueDate,
    dueTime,
    recurrenceRule,
    priority: "none",
    tags: [],
    project: null,
    parts: [],
  };
  const tags = new Map<string, string>();

  for (const candidate of active) {
    const { start, end, removal } = candidate;
    const base = { start, end, text: text.slice(start, end), removal };
    switch (candidate.kind) {
      case "date": {
        // With a repetition, the date is where it starts.
        const own = formatDay(candidate.value(clock.today));
        result.parts.push({ ...base, kind: "date", value: own });
        break;
      }
      case "time":
        result.parts.push({ ...base, kind: "time", value: formatTime(minutesOf(candidate.value)) });
        break;
      case "repeat":
        result.parts.push({ ...base, kind: "repeat", value: toRule(candidate.value) });
        break;
      case "tag":
        if (!tags.has(candidate.value.toLowerCase())) {
          tags.set(candidate.value.toLowerCase(), candidate.value);
        }
        result.parts.push({ ...base, kind: "tag", value: candidate.value });
        break;
      case "project":
        result.project = candidate.value;
        result.parts.push({ ...base, kind: "project", value: candidate.value });
        break;
      case "priority":
        result.priority = candidate.value;
        result.parts.push({ ...base, kind: "priority", value: candidate.value });
        break;
    }
  }
  result.tags = [...tags.values()];
  return result;
}

/**
 * The removals whose words are still in the text. The others are over, so that
 * typing the same words again is recognised.
 */
export function remainingRemovals(
  text: string,
  removed: readonly QuickAddRemoval[],
): QuickAddRemoval[] {
  const words = ` ${tokenize(text)
    .map((token) => token.word)
    .join(" ")} `;
  return removed.filter(({ phrase, occurrence }) => {
    let at = -1;
    for (let found = 0; found <= occurrence; found += 1) {
      at = words.indexOf(` ${phrase} `, at + 1);
      if (at < 0) return false;
    }
    return true;
  });
}
