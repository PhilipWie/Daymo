import { describe, expect, it } from "vitest";

import { parseQuickAdd, type QuickAddKind, type QuickAddResult } from "./index";

// Wednesday, 30 December 2026, 10:00 in Berlin.
const now = new Date("2026-12-30T09:00:00Z");
const timeZone = "Europe/Berlin";

const parse = (text: string, at = now, zone = timeZone) =>
  parseQuickAdd({ text, now: at, timeZone: zone });

/** Only what differs from a task without any recognised part. */
type Expected = Partial<Omit<QuickAddResult, "parts" | "titleOverflow">>;

function summary(result: QuickAddResult) {
  const { title, dueDate, dueTime, recurrenceRule, priority, tags, project } = result;
  return { title, dueDate, dueTime, recurrenceRule, priority, tags, project };
}

const nothing = {
  dueDate: null,
  dueTime: null,
  recurrenceRule: null,
  priority: "none",
  tags: [],
  project: null,
};

const examples: [string, Expected][] = [
  // The examples of the issue.
  ["Zahnarzt morgen 14 Uhr", { title: "Zahnarzt", dueDate: "2026-12-31", dueTime: "14:00" }],
  ["dentist tomorrow 2pm", { title: "dentist", dueDate: "2026-12-31", dueTime: "14:00" }],

  // Days.
  ["Müll heute", { title: "Müll", dueDate: "2026-12-30" }],
  ["Trash today", { title: "Trash", dueDate: "2026-12-30" }],
  ["Morgen Blumen gießen", { title: "Blumen gießen", dueDate: "2026-12-31" }],
  ["Paket übermorgen", { title: "Paket", dueDate: "2027-01-01" }],
  ["Paket uebermorgen", { title: "Paket", dueDate: "2027-01-01" }],
  ["Paket ÜBERMORGEN", { title: "Paket", dueDate: "2027-01-01" }],
  ["Parcel day after tomorrow", { title: "Parcel", dueDate: "2027-01-01" }],
  ["Parcel the day after tomorrow", { title: "Parcel", dueDate: "2027-01-01" }],
  ["Bericht Freitag", { title: "Bericht", dueDate: "2027-01-01" }],
  ["Bericht am Mittwoch", { title: "Bericht", dueDate: "2027-01-06" }],
  ["Bericht nächsten Montag", { title: "Bericht", dueDate: "2027-01-04" }],
  ["Bericht naechsten Montag", { title: "Bericht", dueDate: "2027-01-04" }],
  ["Report next Monday", { title: "Report", dueDate: "2027-01-04" }],
  ["Report on Monday", { title: "Report", dueDate: "2027-01-04" }],
  ["Angebot in 3 Tagen", { title: "Angebot", dueDate: "2027-01-02" }],
  ["Offer in 2 weeks", { title: "Offer", dueDate: "2027-01-13" }],
  ["Offer in a month", { title: "Offer", dueDate: "2027-01-30" }],
  ["TÜV in zwei Jahren", { title: "TÜV", dueDate: "2028-12-30" }],

  // Calendar dates.
  ["Geschenke 24.12.", { title: "Geschenke", dueDate: "2027-12-24" }],
  ["Geschenke am 24.12.2027", { title: "Geschenke", dueDate: "2027-12-24" }],
  ["Geschenke am 24.12.2027.", { title: "Geschenke", dueDate: "2027-12-24" }],
  ["Inventur 30.12.", { title: "Inventur", dueDate: "2026-12-30" }],
  ["Steuer 2.1.", { title: "Steuer", dueDate: "2027-01-02" }],
  ["Geschenke 24. Dezember", { title: "Geschenke", dueDate: "2027-12-24" }],
  ["Geschenke 24. Dez. 2028", { title: "Geschenke", dueDate: "2028-12-24" }],
  ["Gifts Dec 24", { title: "Gifts", dueDate: "2027-12-24" }],
  ["Gifts December 24th, 2028", { title: "Gifts", dueDate: "2028-12-24" }],
  ["Gifts on 24 December", { title: "Gifts", dueDate: "2027-12-24" }],
  ["Picnic May 3", { title: "Picnic", dueDate: "2027-05-03" }],
  ["Review 2027-01-15", { title: "Review", dueDate: "2027-01-15" }],
  ["Schaltjahr 29.2.", { title: "Schaltjahr", dueDate: "2028-02-29" }],

  // Times. It is 10:00, so earlier times are tomorrow.
  ["Anruf um 14 Uhr", { title: "Anruf", dueDate: "2026-12-30", dueTime: "14:00" }],
  ["Anruf 14 Uhr", { title: "Anruf", dueDate: "2026-12-30", dueTime: "14:00" }],
  ["Call 14:30", { title: "Call", dueDate: "2026-12-30", dueTime: "14:30" }],
  ["Anruf um 14.30", { title: "Anruf", dueDate: "2026-12-30", dueTime: "14:30" }],
  ["Anruf 9 Uhr", { title: "Anruf", dueDate: "2026-12-31", dueTime: "09:00" }],
  ["Anruf 10 Uhr", { title: "Anruf", dueDate: "2026-12-30", dueTime: "10:00" }],
  ["Anruf halb drei", { title: "Anruf", dueDate: "2026-12-30", dueTime: "14:30" }],
  ["Anruf um halb eins", { title: "Anruf", dueDate: "2026-12-30", dueTime: "12:30" }],
  ["Anruf Viertel nach 3", { title: "Anruf", dueDate: "2026-12-30", dueTime: "15:15" }],
  ["Anruf Viertel vor elf", { title: "Anruf", dueDate: "2026-12-30", dueTime: "10:45" }],
  ["Call quarter past 3", { title: "Call", dueDate: "2026-12-30", dueTime: "15:15" }],
  ["Call half past two", { title: "Call", dueDate: "2026-12-30", dueTime: "14:30" }],
  ["Call 2pm", { title: "Call", dueDate: "2026-12-30", dueTime: "14:00" }],
  ["Call 2:30 pm", { title: "Call", dueDate: "2026-12-30", dueTime: "14:30" }],
  ["Call 2 p.m.", { title: "Call", dueDate: "2026-12-30", dueTime: "14:00" }],
  ["Call 12am", { title: "Call", dueDate: "2026-12-31", dueTime: "00:00" }],
  ["Call at 9", { title: "Call", dueDate: "2026-12-31", dueTime: "09:00" }],
  ["Call at 3 tomorrow", { title: "Call", dueDate: "2026-12-31", dueTime: "15:00" }],
  ["Treffen um 11 mit Alex", { title: "Treffen mit Alex", dueDate: "2026-12-30", dueTime: "11:00" }],
  ["Essen mittags", { title: "Essen", dueDate: "2026-12-30", dueTime: "12:00" }],
  ["Lunch at noon", { title: "Lunch", dueDate: "2026-12-30", dueTime: "12:00" }],
  ["Morgen 14 Uhr Zahnarzt", { title: "Zahnarzt", dueDate: "2026-12-31", dueTime: "14:00" }],
  ["Zahnarzt Morgen um 8 Uhr", { title: "Zahnarzt", dueDate: "2026-12-31", dueTime: "08:00" }],

  // Repetition.
  ["Vitamine täglich", { title: "Vitamine", recurrenceRule: "FREQ=DAILY", dueDate: "2026-12-30" }],
  ["Vitamins every day at 9", { title: "Vitamins", recurrenceRule: "FREQ=DAILY", dueDate: "2026-12-31", dueTime: "09:00" }],
  ["Müll jeden Montag", { title: "Müll", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO", dueDate: "2027-01-04" }],
  ["Trash every Monday", { title: "Trash", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO", dueDate: "2027-01-04" }],
  ["Sport jeden Mittwoch", { title: "Sport", recurrenceRule: "FREQ=WEEKLY;BYDAY=WE", dueDate: "2026-12-30" }],
  ["Sport jeden Mittwoch 8 Uhr", { title: "Sport", recurrenceRule: "FREQ=WEEKLY;BYDAY=WE", dueDate: "2027-01-06", dueTime: "08:00" }],
  ["Sport jeden Montag und Freitag", { title: "Sport", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,FR", dueDate: "2027-01-01" }],
  ["Gym every Monday, Wednesday and Friday", { title: "Gym", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,WE,FR", dueDate: "2026-12-30" }],
  ["Putzen alle 2 Wochen", { title: "Putzen", recurrenceRule: "FREQ=WEEKLY;INTERVAL=2", dueDate: "2026-12-30" }],
  ["Clean every other week", { title: "Clean", recurrenceRule: "FREQ=WEEKLY;INTERVAL=2", dueDate: "2026-12-30" }],
  ["Clean every other Friday", { title: "Clean", recurrenceRule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=FR", dueDate: "2027-01-01" }],
  ["Miete monatlich ab 2027-01-01", { title: "Miete", recurrenceRule: "FREQ=MONTHLY", dueDate: "2027-01-01" }],
  ["Rent monthly", { title: "Rent", recurrenceRule: "FREQ=MONTHLY", dueDate: "2026-12-30" }],
  ["Backup wöchentlich", { title: "Backup", recurrenceRule: "FREQ=WEEKLY", dueDate: "2026-12-30" }],
  ["TÜV alle drei Jahre", { title: "TÜV", recurrenceRule: "FREQ=YEARLY;INTERVAL=3", dueDate: "2026-12-30" }],
  ["Standup every weekday", { title: "Standup", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", dueDate: "2026-12-30" }],

  // Tags, project and priority.
  ["Flyer #druck #Verein", { title: "Flyer", tags: ["druck", "Verein"] }],
  ["Flyer #druck #Druck", { title: "Flyer", tags: ["druck"] }],
  ["Flyer @Verein", { title: "Flyer", project: "Verein" }],
  ['Flyer @"Summer party"', { title: "Flyer", project: "Summer party" }],
  ["Flyer @„Sommer  Fest“, dringend", { title: "Flyer dringend", project: "Sommer Fest" }],
  ["Flyer !hoch", { title: "Flyer", priority: "high" }],
  ["Flyer !High", { title: "Flyer", priority: "high" }],
  ["Flyer !1", { title: "Flyer", priority: "high" }],
  ["Flyer !2", { title: "Flyer", priority: "medium" }],
  ["Flyer !niedrig", { title: "Flyer", priority: "low" }],

  // Punctuation and several of one kind.
  ["Call mom tomorrow.", { title: "Call mom", dueDate: "2026-12-31" }],
  ["Zahnarzt, morgen, 14 Uhr", { title: "Zahnarzt", dueDate: "2026-12-31", dueTime: "14:00" }],
  ["Bring cake tomorrow!", { title: "Bring cake!", dueDate: "2026-12-31" }],
  ["Meeting Monday moved to Friday", { title: "Meeting Monday moved to", dueDate: "2027-01-01" }],
  ["Log on tomorrow", { title: "Log on", dueDate: "2026-12-31" }],

  // A deadline word belongs to the date.
  ["Steuererklärung bis Freitag", { title: "Steuererklärung", dueDate: "2027-01-01" }],
  ["Geschenk bis zum 24.12. besorgen", { title: "Geschenk besorgen", dueDate: "2027-12-24" }],
  ["Report by Friday 5pm", { title: "Report", dueDate: "2027-01-01", dueTime: "17:00" }],
  ["Report until Friday", { title: "Report", dueDate: "2027-01-01" }],
  ["Report due Monday", { title: "Report", dueDate: "2027-01-04" }],
  ["Steuer spätestens 31.5.", { title: "Steuer", dueDate: "2027-05-31" }],
  ["Abgabe bis spätestens nächsten Freitag 12 Uhr", { title: "Abgabe", dueDate: "2027-01-01", dueTime: "12:00" }],
  ["Geschenk kaufen vor Freitag", { title: "Geschenk kaufen", dueDate: "2027-01-01" }],
  ["Zeitung abbestellen zum 1.3.", { title: "Zeitung abbestellen", dueDate: "2027-03-01" }],
  ["Treffen gegen 15 Uhr", { title: "Treffen", dueDate: "2026-12-30", dueTime: "15:00" }],
  ["Party Samstag ab 20 Uhr", { title: "Party", dueDate: "2027-01-02", dueTime: "20:00" }],

  // Weekly by the plural, and days after a weekly rule.
  ["Sport montags 18 Uhr", { title: "Sport", dueDate: "2027-01-04", dueTime: "18:00", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO" }],
  ["Yoga montags und mittwochs", { title: "Yoga", dueDate: "2026-12-30", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,WE" }],
  ["Bins on Mondays", { title: "Bins", dueDate: "2027-01-04", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO" }],
  ["Meeting montags bis freitags 9 Uhr", { title: "Meeting", dueDate: "2026-12-31", dueTime: "09:00", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" }],
  ["Daycare every Monday to Wednesday", { title: "Daycare", dueDate: "2026-12-30", recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,TU,WE" }],
  ["alle 2 Wochen montags Wäsche", { title: "Wäsche", dueDate: "2027-01-04", recurrenceRule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO" }],
  ["weekly on Friday review", { title: "review", dueDate: "2027-01-01", recurrenceRule: "FREQ=WEEKLY;BYDAY=FR" }],
  ["Laufen jeden 2. Tag", { title: "Laufen", dueDate: "2026-12-30", recurrenceRule: "FREQ=DAILY;INTERVAL=2" }],
  ["Backup jede Nacht um 3", { title: "Backup", dueDate: "2026-12-31", dueTime: "03:00", recurrenceRule: "FREQ=DAILY" }],

  // A day of the month.
  ["Miete überweisen am 1. jeden Monat", { title: "Miete überweisen", dueDate: "2027-01-01", recurrenceRule: "FREQ=MONTHLY;BYMONTHDAY=1" }],
  ["Miete jeden 1. im Monat", { title: "Miete", dueDate: "2027-01-01", recurrenceRule: "FREQ=MONTHLY;BYMONTHDAY=1" }],
  ["Rent on the 1st of every month", { title: "Rent", dueDate: "2027-01-01", recurrenceRule: "FREQ=MONTHLY;BYMONTHDAY=1" }],
  ["Rent every month on the 15th", { title: "Rent", dueDate: "2027-01-15", recurrenceRule: "FREQ=MONTHLY;BYMONTHDAY=15" }],
  ["Pay rent monthly on the 1st", { title: "Pay rent", dueDate: "2027-01-01", recurrenceRule: "FREQ=MONTHLY;BYMONTHDAY=1" }],
  ["Miete am 31. jeden Monat", { title: "Miete", dueDate: "2026-12-31", recurrenceRule: "FREQ=MONTHLY;BYMONTHDAY=31" }],

  // A time with a part of the day.
  ["Anruf 8 Uhr abends", { title: "Anruf", dueDate: "2026-12-30", dueTime: "20:00" }],
  ["Server 2 Uhr nachts", { title: "Server", dueDate: "2026-12-31", dueTime: "02:00" }],
  ["Anruf 7 Uhr morgens", { title: "Anruf", dueDate: "2026-12-31", dueTime: "07:00" }],
  ["Anruf 3 Uhr nachmittags", { title: "Anruf", dueDate: "2026-12-30", dueTime: "15:00" }],
  ["Call 8 in the evening", { title: "Call", dueDate: "2026-12-30", dueTime: "20:00" }],
  ["Anruf 14 Uhr morgens", { title: "Anruf", dueDate: "2026-12-30", dueTime: "14:00" }],
  ["Abends um 7 joggen", { title: "joggen", dueDate: "2026-12-30", dueTime: "19:00" }],
  ["12 Uhr nachts Countdown", { title: "Countdown", dueDate: "2026-12-31", dueTime: "00:00" }],
  ["Kaffee um 3 nachmittags", { title: "Kaffee", dueDate: "2026-12-30", dueTime: "15:00" }],

  // A day with a part of the day.
  ["Kino heute Abend", { title: "Kino", dueDate: "2026-12-30", dueTime: "19:00" }],
  ["Essen Freitagabend", { title: "Essen", dueDate: "2027-01-01", dueTime: "19:00" }],
  ["Essen Freitag Abend", { title: "Essen", dueDate: "2027-01-01", dueTime: "19:00" }],
  ["Lauf morgen früh", { title: "Lauf", dueDate: "2026-12-31", dueTime: "09:00" }],
  ["Lauf morgen Nachmittag", { title: "Lauf", dueDate: "2026-12-31", dueTime: "15:00" }],
  ["Essen heute Mittag", { title: "Essen", dueDate: "2026-12-30", dueTime: "12:00" }],
  ["Movie tonight", { title: "Movie", dueDate: "2026-12-30", dueTime: "19:00" }],
  ["Run tomorrow morning", { title: "Run", dueDate: "2026-12-31", dueTime: "09:00" }],
  ["Drinks Friday evening", { title: "Drinks", dueDate: "2027-01-01", dueTime: "19:00" }],
  ["Yoga this evening", { title: "Yoga", dueDate: "2026-12-30", dueTime: "19:00" }],
  ["Sonntagmorgen Brötchen holen", { title: "Brötchen holen", dueDate: "2027-01-03", dueTime: "09:00" }],
  ["morgen in der Früh Brötchen", { title: "Brötchen", dueDate: "2026-12-31", dueTime: "09:00" }],
  ["Heute Morgen vergessen", { title: "vergessen", dueDate: "2026-12-30", dueTime: "09:00" }],
  ["Montag morgen joggen", { title: "joggen", dueDate: "2027-01-04", dueTime: "09:00" }],
  ["Essen Freitagabend 20 Uhr", { title: "Essen", dueDate: "2027-01-01", dueTime: "20:00" }],
  ["Kino heute Abend um 8", { title: "Kino", dueDate: "2026-12-30", dueTime: "20:00" }],
  ["heute Nacht um 2 Server neu starten", { title: "Server neu starten", dueDate: "2026-12-31", dueTime: "02:00" }],
  ["jeden Abend Zähne putzen", { title: "Zähne putzen", dueDate: "2026-12-30", dueTime: "19:00", recurrenceRule: "FREQ=DAILY" }],
  ["water plants every morning", { title: "water plants", dueDate: "2026-12-31", dueTime: "09:00", recurrenceRule: "FREQ=DAILY" }],
  ["freitagabends Sport", { title: "Sport", dueDate: "2027-01-01", dueTime: "19:00", recurrenceRule: "FREQ=WEEKLY;BYDAY=FR" }],
  ["Every Sunday evening call grandma", { title: "call grandma", dueDate: "2027-01-03", dueTime: "19:00", recurrenceRule: "FREQ=WEEKLY;BYDAY=SU" }],
  ["jeden Morgen um 7 Tabletten", { title: "Tabletten", dueDate: "2026-12-31", dueTime: "07:00", recurrenceRule: "FREQ=DAILY" }],

  // Next week and next month.
  ["Planung nächste Woche", { title: "Planung", dueDate: "2027-01-04" }],
  ["Planning next week", { title: "Planning", dueDate: "2027-01-04" }],
  ["Planning next month", { title: "Planning", dueDate: "2027-01-01" }],
  ["Fenster putzen nächsten Monat", { title: "Fenster putzen", dueDate: "2027-01-01" }],
  ["submit report by next week", { title: "submit report", dueDate: "2027-01-04" }],
  ["Nächste Woche Freitag Zahnarzt", { title: "Zahnarzt", dueDate: "2027-01-08" }],
  ["dentist next week on Tuesday", { title: "dentist", dueDate: "2027-01-05" }],

  // Joined times are too much for one task.
  ["Medikamente täglich um 8 und 20 Uhr", { title: "Medikamente um 8 und 20 Uhr", dueDate: "2026-12-30", recurrenceRule: "FREQ=DAILY" }],
  ["Meds daily at 8 and 8pm", { title: "Meds at 8 and 8pm", dueDate: "2026-12-30", recurrenceRule: "FREQ=DAILY" }],

  // Other everyday inputs.
  ["morgen um 9 Zahnarzt", { title: "Zahnarzt", dueDate: "2026-12-31", dueTime: "09:00" }],
  ["Call mom tonight at 8", { title: "Call mom", dueDate: "2026-12-30", dueTime: "20:00" }],
  ["Heute, 15 Uhr: Review", { title: "Review", dueDate: "2026-12-30", dueTime: "15:00" }],
  ["Kapitel 3 bis Freitag lesen", { title: "Kapitel 3 lesen", dueDate: "2027-01-01" }],
  ["Oma anrufen Sonntag Nachmittag", { title: "Oma anrufen", dueDate: "2027-01-03", dueTime: "15:00" }],
  ["in einer Woche Reifen wechseln", { title: "Reifen wechseln", dueDate: "2027-01-06" }],
  ["Zug 7:42 morgen", { title: "Zug", dueDate: "2026-12-31", dueTime: "07:42" }],
  ["Rechnung vom 1.12. bezahlen bis 15.1.", { title: "Rechnung vom 1.12. bezahlen", dueDate: "2027-01-15" }],
  ["Steuer bis 31.5. #finanzen !hoch @Privat", { title: "Steuer", dueDate: "2027-05-31", tags: ["finanzen"], project: "Privat", priority: "high" }],

  // Without a title, the text stays the title.
  ["morgen 14 Uhr", { title: "morgen 14 Uhr", dueDate: "2026-12-31", dueTime: "14:00" }],
  ["#idee", { title: "#idee", tags: ["idee"] }],
  ["heute !", { title: "heute !", dueDate: "2026-12-30" }],
];

describe("quick add", () => {
  it.each(examples)("reads %j", (text, expected) => {
    expect(summary(parse(text))).toEqual({ title: text, ...nothing, ...expected });
  });
});

describe("words that only look like something", () => {
  it.each([
    "Guten Morgen Karte",
    "guten morgen sagen",
    "Morgenrunde planen",
    "Die Morgen Routine",
    "am Morgen joggen",
    "You may 3 times retry",
    "they may help",
    "Buy sun cream",
    "I sat there so long",
    "Mi Casa Mittel",
    "3 Tage Urlaub planen",
    "Update auf Version 2.10",
    "Update auf Version 2.10.",
    "Kapitel 14.3 lesen",
    "Kapitel 1.2. lesen",
    "Release 1.2.10",
    "Learn C# and F#",
    "Fix issue #12",
    "Mail to someone@example.org",
    "Wow!",
    "Buy 14 eggs",
    "Call 0.30",
    "Mix 1/2 and 24/7",
    "Termin 3/4",
    "Preis um 5 Prozent erhöhen",
    "Look at 9 photos",
    "Treffen 2 am Bahnhof",
    "Review last Monday",
    "Fotos vom letzten Freitag",
    "Daily vorbereiten",
    "alle Tage wieder",
    "Run 5h",
    "Room 25:00",
    "Am 31.4. gibt es nicht",
    "Today's news",
    "Montag-Meeting vorbereiten",
    "Ask !5 and !urgent",
    "Plan for 2027",
    "Tür bis oben streichen",
    "Tickets für 24.12. kaufen",
    "Tickets für Freitag um 14 Uhr kaufen",
    "Kuchen für heute Abend backen",
    "Buch über den 24. Dezember lesen",
    "Report about next week",
    "Flug buchen für nächsten Monat",
    "Rückruf von gestern",
    "Rückruf von heute",
    "Thema der nächsten Woche",
    "Ende nächster Woche abgeben",
    "Abendkleid kaufen",
    "Abend mit Anna planen",
    "Morning Show ansehen",
    "Workshop 14-16 Uhr",
    "Workshop von 14 bis 16 Uhr",
    "Anruf zwischen 14 und 16 Uhr",
    "Meet 2pm - 4pm",
    "Arbeit 9 bis 17 Uhr",
    "Urlaub von Montag bis Freitag",
    "Urlaub vom 24. bis 31.12. planen",
    "Konferenz 3 to 5 May",
    "Müll morgen und übermorgen",
    "Montag, Mittwoch und Freitag Training",
    "Bewerbung bis Ende Januar",
    "Timer in 2 Stunden",
    "Putzen every weekend",
    "Sport Mo und Mi",
    '@"unclosed',
  ])("keeps %j", (text) => {
    expect(parse(text)).toMatchObject({ title: text, parts: [], ...nothing });
  });
});

describe("parts", () => {
  const text = "Bitte am Freitag um 14 Uhr #büro @Haus !hoch jede Woche anrufen";

  it("returns the range of each part in the original text", () => {
    const { parts } = parse(text);
    expect(parts.map((part) => [part.kind, part.text, part.value])).toEqual([
      ["date", "am Freitag", "2027-01-01"],
      ["time", "um 14 Uhr", "14:00"],
      ["tag", "#büro", "büro"],
      ["project", "@Haus", "Haus"],
      ["priority", "!hoch", "high"],
      ["repeat", "jede Woche", "FREQ=WEEKLY"],
    ]);
    for (const part of parts) expect(text.slice(part.start, part.end)).toBe(part.text);
  });

  it("keeps ranges right with decomposed letters and emoji", () => {
    const decomposed = "🎉 u\u0308bermorgen #Bu\u0308ro feiern";
    const result = parse(decomposed);
    expect(result.parts.map((part) => part.text)).toEqual(["u\u0308bermorgen", "#Bu\u0308ro"]);
    expect(result).toMatchObject({ title: "🎉 feiern", tags: ["Büro"], dueDate: "2027-01-01" });
  });

  const kinds: [QuickAddKind, object][] = [
    ["date", { title: "Bitte am Freitag anrufen", dueDate: "2026-12-30" }],
    ["time", { title: "Bitte um 14 Uhr anrufen", dueTime: null }],
    ["tag", { title: "Bitte #büro anrufen", tags: [] }],
    ["project", { title: "Bitte @Haus anrufen", project: null }],
    ["priority", { title: "Bitte !hoch anrufen", priority: "none" }],
    ["repeat", { title: "Bitte jede Woche anrufen", recurrenceRule: null }],
  ];

  it.each(kinds)("puts a removed %s back into the title and keeps the rest", (kind, expected) => {
    const before = parse(text);
    const removed = before.parts.filter((part) => part.kind === kind);
    const after = parseQuickAdd({
      text,
      now,
      timeZone,
      removed: removed.map((part) => part.removal),
    });

    expect(after).toMatchObject(expected);
    expect(after.parts).toEqual(before.parts.filter((part) => part.kind !== kind));
  });

  it("does not bring another phrase into effect", () => {
    const first = parse("Monday moved to Friday");
    const removed = [first.parts[0]!.removal];
    const result = parseQuickAdd({ text: "Monday moved to Friday", now, timeZone, removed });
    expect(result).toMatchObject({ title: "Monday moved to Friday", dueDate: null, parts: [] });
  });

  it("keeps a removal while the user types before and after the part", () => {
    const removed = [parse("Karte morgen").parts[0]!.removal];
    const result = parseQuickAdd({
      text: "Neue Karte am Freitag für Oma morgen kaufen #post",
      now,
      timeZone,
      removed,
    });
    expect(result.parts.map((part) => part.kind)).toEqual(["tag"]);

    const typedOn = parseQuickAdd({ text: "Schöne Karte für morgen kaufen", now, timeZone, removed });
    expect(typedOn).toMatchObject({ title: "Schöne Karte für morgen kaufen", dueDate: null });
  });

  it("recognises the same words again when they are typed once more", () => {
    const removed = [parse("tomorrow").parts[0]!.removal];
    const result = parseQuickAdd({
      text: "tomorrow never dies, watch tomorrow",
      now,
      timeZone,
      removed,
    });
    expect(result).toMatchObject({ title: "tomorrow never dies, watch", dueDate: "2026-12-31" });
  });

  const without = (text: string, pick: (kind: QuickAddKind) => boolean) => {
    const removed = parse(text)
      .parts.filter((part) => pick(part.kind))
      .map((part) => part.removal);
    return parseQuickAdd({ text, now, timeZone, removed });
  };

  it.each([
    ["Essen heute Abend", "Essen Abend", "Essen heute Abend"],
    // One word says both: without its time, the day keeps the word.
    ["Essen Freitagabend", "Essen", "Essen Freitagabend"],
    ["Movie tonight", "Movie", "Movie tonight"],
  ])("removes the default time or the day of %j", (text, withoutTime, withoutDay) => {
    expect(without(text, (kind) => kind === "time")).toMatchObject({
      title: withoutTime,
      dueTime: null,
      parts: [{ kind: "date" }],
    });
    // The default time goes with its day.
    expect(without(text, (kind) => kind === "date")).toMatchObject({
      title: withoutDay,
      dueDate: null,
      dueTime: null,
      parts: [],
    });
  });

  it("gives a default time without own words an empty range", () => {
    expect(parse("Essen Freitagabend").parts).toMatchObject([
      { kind: "date", text: "Freitagabend", value: "2027-01-01" },
      { kind: "time", text: "", value: "19:00", start: 18, end: 18 },
    ]);
  });

  it("does not add a default time when the explicit one is removed", () => {
    expect(without("Essen heute Abend um 8", (kind) => kind === "time")).toMatchObject({
      title: "Essen um 8",
      dueTime: null,
    });
  });

  it("removes one of several tags", () => {
    const removed = [parse("A #one #two").parts[1]!.removal];
    const result = parseQuickAdd({ text: "A #one #two", now, timeZone, removed });
    expect(result).toMatchObject({ title: "A #two", tags: ["one"] });
  });
});

describe("dates in the time zone", () => {
  const at = (instant: string, zone: string, text: string) => {
    const { dueDate, dueTime } = parse(text, new Date(instant), zone);
    return `${dueDate} ${dueTime ?? ""}`.trim();
  };

  it.each([
    // The turn of the year.
    ["2026-12-31T22:59:00Z", "Europe/Berlin", "morgen", "2027-01-01"],
    ["2026-12-31T23:00:00Z", "Europe/Berlin", "morgen", "2027-01-02"],
    ["2026-12-31T23:00:00Z", "Europe/Berlin", "31.12.", "2027-12-31"],
    ["2026-12-31T22:00:00Z", "Europe/Berlin", "at 9", "2027-01-01 09:00"],
    // 29 February and the end of a month.
    ["2028-02-28T12:00:00Z", "Europe/Berlin", "tomorrow", "2028-02-29"],
    ["2027-02-28T12:00:00Z", "Europe/Berlin", "tomorrow", "2027-03-01"],
    ["2027-01-31T12:00:00Z", "Europe/Berlin", "in 1 month", "2027-02-28"],
    ["2028-02-29T12:00:00Z", "Europe/Berlin", "in 1 year", "2029-02-28"],
    ["2028-02-29T12:00:00Z", "Europe/Berlin", "29.2.", "2028-02-29"],
    ["2028-03-01T12:00:00Z", "Europe/Berlin", "Feb 29", "2032-02-29"],
    ["2096-03-01T12:00:00Z", "UTC", "29.2.", "2104-02-29"],
    // Clocks go forward on 28 March 2027: 02:30 does not exist.
    ["2027-03-28T00:30:00Z", "Europe/Berlin", "02:30", "2027-03-28 02:30"],
    ["2027-03-28T01:10:00Z", "Europe/Berlin", "02:30", "2027-03-29 02:30"],
    ["2027-03-27T22:59:00Z", "Europe/Berlin", "tomorrow", "2027-03-28"],
    ["2027-03-27T23:00:00Z", "Europe/Berlin", "tomorrow", "2027-03-29"],
    // Clocks go back on 31 October 2027: 02:30 exists twice.
    ["2027-10-31T00:10:00Z", "Europe/Berlin", "02:30", "2027-10-31 02:30"],
    ["2027-10-31T00:45:00Z", "Europe/Berlin", "02:30", "2027-11-01 02:30"],
    ["2027-10-31T01:10:00Z", "Europe/Berlin", "02:30", "2027-10-31 02:30"],
    ["2027-10-30T22:00:00Z", "Europe/Berlin", "tomorrow", "2027-11-01"],
    // Both sides of the date line, at the same instant.
    ["2026-12-31T10:30:00Z", "Pacific/Kiritimati", "heute", "2027-01-01"],
    ["2026-12-31T10:30:00Z", "Pacific/Pago_Pago", "heute", "2026-12-30"],
    // Midnight is hour 0, not hour 24, in every engine.
    ["2026-12-30T23:00:00Z", "Europe/Berlin", "00:00", "2026-12-31 00:00"],
    ["2026-12-30T23:00:01Z", "Europe/Berlin", "00:00", "2027-01-01 00:00"],
    ["2026-12-30T18:15:00Z", "Asia/Kathmandu", "heute", "2026-12-31"],
  ])("at %s in %s reads %j as %s", (instant, zone, text, expected) => {
    expect(at(instant, zone, text)).toBe(expected);
  });

  it("rejects an unknown time zone", () => {
    expect(() => parse("heute", now, "Mars/Olympus")).toThrow(RangeError);
  });
});
