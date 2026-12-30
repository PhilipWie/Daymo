// The parser of quick add (M-TASK-04). It is a pure function: the caller passes
// the current instant and the time zone. German and English are always
// recognised together. When in doubt it recognises too little.
//
// Rules that decide in doubt:
// - One date, time, repetition, project and priority count. If there are several,
//   the last one does and the others stay in the title. Every tag counts.
// - A date without a year is the next one that is not in the past.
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
// - A bare number is never a time or a date, and weekdays are not abbreviated.
// - A repetition starts on the given date, or today, on the first day that its
//   rule allows. A weekly "Monday" rule can start today.
//
// Removing a part: each part carries a `removal`, which names it by kind, by its
// words and by how many equal phrases stand before it. Positions would move with
// every key press before the part, these do not: text typed after the part, or
// other text before it, keeps the removal. It ends when the words of the part
// change, and it moves to the new phrase if the same words are typed before it.
// Which phrase counts is decided before removals, so removing one never brings
// another into effect.

import { maxLength, maxTagsPerTask } from "../task-input";
import type { TaskPriority } from "../task-values";
import { formatDay, wallClock, type WallClock } from "./calendar";
import { phraseAt, type Match } from "./phrases";
import { firstOccurrence, toRule, type Repetition } from "./recurrence";
import { tokenize, type Token } from "./tokens";

export type QuickAddKind = Match["kind"];

export type QuickAddRemoval = {
  kind: QuickAddKind;
  /** The words of the part without a connecting word, in lower case. */
  phrase: string;
  /** How many equal phrases of this kind stand before it. */
  occurrence: number;
};

export type QuickAddPart = {
  /** The range in the original text, as `text.slice(start, end)` takes it. */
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

type Candidate = Match & { start: number; removal: QuickAddRemoval };

function findCandidates(tokens: Token[]): Candidate[] {
  const candidates: Candidate[] = [];
  const seen = new Map<string, number>();
  for (let index = 0; index < tokens.length;) {
    const found = phraseAt(tokens, index);
    if (!found) {
      index += 1;
      continue;
    }
    const phrase = tokens
      .slice(found.from, found.to)
      .map((token) => token.word)
      .join(" ");
    const key = `${found.kind} ${phrase}`;
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    candidates.push({
      ...found,
      start: tokens[index]!.start,
      removal: { kind: found.kind, phrase, occurrence },
    });
    index = found.to;
  }
  return candidates;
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
    if (candidate.kind === "time") time = candidate.value;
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
  const active = select(findCandidates(tokenize(text))).filter(
    (candidate) => !removed.some((removal) => sameRemoval(removal, candidate.removal)),
  );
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
        result.parts.push({ ...base, kind: "time", value: formatTime(candidate.value) });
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
