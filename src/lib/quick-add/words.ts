// The words that several kinds of phrases share, and helpers to read tokens.

import type { Token } from "./tokens";

export const table = <Value>(entries: Record<string, Value>) => new Map(Object.entries(entries));
export const set = (words: string) => new Set(words.split(" "));

export const isOpen = (tokens: Token[], index: number) => tokens[index]?.open === true;
export const wordAt = (tokens: Token[], index: number) => tokens[index]?.word ?? "";
/** The word of a token that continues a phrase, or "" if punctuation ends it before. */
export const nextWord = (tokens: Token[], index: number) =>
  isOpen(tokens, index - 1) ? wordAt(tokens, index) : "";

export const weekdayNames = table({
  montag: 0, monday: 0,
  dienstag: 1, tuesday: 1,
  mittwoch: 2, wednesday: 2,
  donnerstag: 3, thursday: 3,
  freitag: 4, friday: 4,
  samstag: 5, sonnabend: 5, saturday: 5,
  sonntag: 6, sunday: 6,
});

/** "montags" and "Mondays" mean every week. */
export const weekdayPlurals = table({
  montags: 0, mondays: 0,
  dienstags: 1, tuesdays: 1,
  mittwochs: 2, wednesdays: 2,
  donnerstags: 3, thursdays: 3,
  freitags: 4, fridays: 4,
  samstags: 5, sonnabends: 5, saturdays: 5,
  sonntags: 6, sundays: 6,
});

export const monthNames = table({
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

export const numberWords = table({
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

/** "a", "an" and the forms of "ein", which are no counts of hours or intervals. */
export const isArticle = (word: string) =>
  word === "a" || word === "an" || /^ein(e|em|er)?$/.test(word);

export const nextWords = set(
  "nächsten naechsten nächste naechste nächster naechster nächstes naechstes " +
    "kommenden kommende kommender next coming this diesen diese",
);

/** Joins the two ends of a range. */
export const rangeWords = set("bis to until till - – —");

/** After a number, these make it an amount and not an hour or a date. */
export const amountWords = set(
  "prozent percent % euro € dollar stück mal times minuten minutes stunden hours km kg liter",
);
