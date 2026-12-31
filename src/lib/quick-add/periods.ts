// Parts of the day, such as "abends" or "in the evening".

import type { Token } from "./tokens";
import { nextWord, table, wordAt } from "./words";

export type PeriodName = "morning" | "noon" | "afternoon" | "evening" | "night";

/** The time that a day with a part of the day gets, in hours. A night has none. */
export const defaultHours: Record<PeriodName, number | null> = {
  morning: 9,
  noon: 12,
  afternoon: 15,
  evening: 19,
  night: null,
};

/** After or before a time: "8 Uhr abends", "morgens um 7". */
export const timeAdverbs = table<PeriodName>({
  morgens: "morning", vormittags: "morning", mittags: "noon", nachmittags: "afternoon",
  abends: "evening", nachts: "night",
});
const germanNouns = table<PeriodName>({
  morgen: "morning", vormittag: "morning", mittag: "noon", nachmittag: "afternoon",
  abend: "evening",
});
const englishNouns = table<PeriodName>({
  morning: "morning", afternoon: "afternoon", evening: "evening",
});
/** Directly after a day: "heute Abend", "tomorrow night", "morgen früh". */
const dayWords = table<PeriodName>({
  ...Object.fromEntries(germanNouns),
  ...Object.fromEntries(englishNouns),
  früh: "morning", frueh: "morning", morgens: "morning", vormittags: "morning",
  mittags: "noon", nachmittags: "afternoon", abends: "evening",
  noon: "noon", night: "evening", nacht: "night",
});
/** The part of the day that "jeden Abend" or "Freitagabend" names. */
export const periodNoun = (word: string): PeriodName | undefined =>
  word === "nacht" || word === "night"
    ? "night"
    : (germanNouns.get(word) ?? englishNouns.get(word));

export type Period = { name: PeriodName; to: number };

/** "am Abend" and "in the evening", from the preposition. */
function longForm(tokens: Token[], index: number): Period | null {
  const word = wordAt(tokens, index);
  if (word === "am") {
    const name = germanNouns.get(nextWord(tokens, index + 1));
    return name ? { name, to: index + 2 } : null;
  }
  if (word !== "in") return null;
  const article = nextWord(tokens, index + 1);
  const noun = nextWord(tokens, index + 2);
  const name =
    article === "the"
      ? englishNouns.get(noun)
      : article === "der" && (noun === "früh" || noun === "frueh")
        ? "morning"
        : article === "der" && noun === "nacht"
          ? "night"
          : undefined;
  return name ? { name, to: index + 3 } : null;
}

/** The part of the day that belongs to the time before or after it. */
export function timePeriodAt(tokens: Token[], index: number): Period | null {
  const word = wordAt(tokens, index);
  const adverb = timeAdverbs.get(word) ?? (word === "früh" ? "morning" : undefined);
  if (adverb) return { name: adverb, to: index + 1 };
  if (word === "at" && nextWord(tokens, index + 1) === "night") {
    return { name: "night", to: index + 2 };
  }
  return longForm(tokens, index);
}

/**
 * The part of the day that follows a day. Two of them, as in "morgens und
 * abends", are too much for one task, so neither counts.
 */
export function dayPeriodAt(tokens: Token[], index: number): Period | null {
  const name = dayWords.get(wordAt(tokens, index));
  const found = name ? { name, to: index + 1 } : longForm(tokens, index);
  if (!found) return null;
  const joiner = nextWord(tokens, found.to);
  if (joiner === "und" || joiner === "and") {
    if (dayWords.has(nextWord(tokens, found.to + 1))) return null;
  }
  return found;
}
