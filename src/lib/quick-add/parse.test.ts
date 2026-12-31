import { describe, expect, it } from "vitest";

import { examples, lookalikes } from "./examples";
import { parseQuickAdd, remainingRemovals, type QuickAddKind, type QuickAddResult } from "./index";

// Wednesday, 30 December 2026, 10:00 in Berlin.
const now = new Date("2026-12-30T09:00:00Z");
const timeZone = "Europe/Berlin";

const parse = (text: string, at = now, zone = timeZone) =>
  parseQuickAdd({ text, now: at, timeZone: zone });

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

describe("quick add", () => {
  it.each(examples)("reads %j", (text, expected) => {
    expect(summary(parse(text))).toEqual({ title: text, ...nothing, ...expected });
  });
});

describe("words that only look like something", () => {
  it.each(lookalikes)("keeps %j", (text) => {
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

  it.each([
    ["the words are gone", "Karte", 0],
    ["a word is being retyped", "Karte morge", 0],
    ["the words are still there", "Neue Karte morgen kaufen", 1],
    ["they stand in another sentence", "Morgen nicht", 1],
  ])("keeps or ends a removal when %s", (_, text, left) => {
    const removed = [parse("Karte morgen").parts[0]!.removal];
    expect(remainingRemovals(text, removed)).toHaveLength(left);
  });

  it("ends only the removal of the phrase that is gone", () => {
    const removed = parse("A #one #one").parts.map((part) => part.removal);
    expect(remainingRemovals("A #one", removed)).toEqual([removed[0]]);
  });

  it("names the day of the remaining words once a time after midnight is removed", () => {
    const text = "Anruf morgen Abend um 12";
    expect(parse(text)).toMatchObject({ dueDate: "2027-01-01", dueTime: "00:00" });
    const time = parse(text).parts.filter((part) => part.kind === "time");
    const after = parseQuickAdd({ text, now, timeZone, removed: time.map((part) => part.removal) });
    expect(after).toMatchObject({
      title: "Anruf um 12",
      dueDate: "2026-12-31",
      dueTime: null,
      parts: [{ kind: "date", value: "2026-12-31" }],
    });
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
    // 00:30 on 31 December: "heute Nacht" is this night until its hour.
    ["2026-12-30T23:30:00Z", "Europe/Berlin", "heute Nacht um 2", "2026-12-31 02:00"],
    ["2026-12-31T01:30:00Z", "Europe/Berlin", "heute Nacht um 2", "2027-01-01 02:00"],
    ["2026-12-30T23:30:00Z", "Europe/Berlin", "tonight at 1", "2026-12-31 01:00"],
    ["2026-12-30T21:00:00Z", "Europe/Berlin", "heute Nacht um 2", "2026-12-31 02:00"],
    ["2026-12-30T23:30:00Z", "Europe/Berlin", "tonight at 12", "2027-01-01 00:00"],
  ])("at %s in %s reads %j as %s", (instant, zone, text, expected) => {
    expect(at(instant, zone, text)).toBe(expected);
  });

  it("rejects an unknown time zone", () => {
    expect(() => parse("heute", now, "Mars/Olympus")).toThrow(RangeError);
  });
});
