import { describe, expect, it } from "vitest";

import { createTaskSchema, maxLength, maxTagsPerTask } from "../task-input";
import { parseQuickAdd, type QuickAddResult } from "./index";

const now = new Date("2026-12-30T09:00:00Z");
const timeZone = "Europe/Berlin";
const parse = (text: string) => parseQuickAdd({ text, now, timeZone });

/** The fields that the UI passes on, apart from the names that it resolves. */
function expectValid({ title, priority, dueDate, dueTime }: QuickAddResult) {
  const checked = createTaskSchema.safeParse({ title, priority, dueDate, dueTime });
  expect(checked.error).toBeUndefined();
  expect(checked.data?.title).toBe(title);
}

const squash = (text: string) => text.replace(/[\s\0,.;:]/g, "");

function expectConsistent(text: string, result: QuickAddResult) {
  let position = 0;
  let outside = "";
  for (const part of result.parts) {
    expect(part.start).toBeGreaterThanOrEqual(position);
    // Only a default time can be without words.
    expect(part.end).toBeGreaterThanOrEqual(part.start);
    if (part.end === part.start) expect(part.kind).toBe("time");
    expect(text.slice(part.start, part.end)).toBe(part.text);
    outside += `${text.slice(position, part.start)} `;
    position = part.end;
  }
  outside += text.slice(position);
  // Without a title of its own, the whole text is the title.
  const bare = squash(outside).replace(/[!?–-]/g, "") === "";
  const expected = bare ? squash(text) : squash(outside);
  expect(squash(result.title + result.titleOverflow)).toBe(expected);

  if (squash(text) !== "") expectValid(result);
  expect(result.tags.length).toBeLessThanOrEqual(maxTagsPerTask);
  for (const tag of result.tags) expect(tag.length).toBeLessThanOrEqual(maxLength.tagName);
  expect(result.project?.length ?? 0).toBeLessThanOrEqual(maxLength.projectName);
}

const fragments = [
  "morgen", "Morgen", "heute", "tomorrow", "in", "3", "Tagen", "weeks", "am", "um", "on", "at",
  "14", "Uhr", "halb", "drei", "Viertel", "nach", "pm", "p.m.", "noon", "24.12.", "24.", "Dezember",
  "Dec", "May", "2027", "2027-01-15", "99999", "31.4.", "Montag", "next", "jeden", "every", "other",
  "alle", "2", "und", "daily", "täglich", "day", "after", "the", "#a", "#", "@b", '@"', '"', "@“x y”",
  "!1", "!hoch", "!", "?", ",", ".", ":", "-", "Zahnarzt", "e@example.org", "C#", "🎉", "\ud800",
  "bis", "zum", "by", "für", "for", "die", "montags", "Freitag", "Abend", "abends", "Freitagabend",
  "tonight", "früh", "nächste", "Woche", "week", "Monat", "month", "im", "of", "1.", "15th", "von",
  "to", "-", "ab", "the", "nachts", "Nacht", "morning", "weekly",
  "bis", "15.10", "12", "24.12.27", "ersten", "first", "letzten", "am", "morgen", "Freitag,",
  "4.", "Januar", "heute", "abends",
  "von", "24.12", "1.3", "-", "15.30", "10.11.12", "nachts", "Monat", "August", "9",
  "u\u0308", "İ", "\0", "  ", "\n", "\u00a0", "constructor", "__proto__", "toString",
];

/** A small seeded generator, so that a failure can be repeated. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

describe("quick add on any input", () => {
  it("never throws, never overlaps, loses nothing and passes the schema", () => {
    const next = random(28);
    for (let round = 0; round < 5_000; round += 1) {
      let text = "";
      for (let count = next(12); count > 0; count -= 1) {
        text += fragments[next(fragments.length)]!;
        if (next(5) > 0) text += " ";
      }
      const result = parse(text);
      expectConsistent(text, result);

      const removed = result.parts.filter(() => next(2) === 0).map((part) => part.removal);
      expectConsistent(text, parseQuickAdd({ text, now, timeZone, removed }));
    }
  });

  it("cuts a long title and returns the rest", () => {
    const result = parse(`${"a".repeat(maxLength.title - 1)}🎉 and more tomorrow`);
    expect(result.title).toBe("a".repeat(maxLength.title - 1));
    expect(result.titleOverflow).toBe("🎉 and more");
    expectValid(result);
  });

  it("keeps names that are too long in the title", () => {
    for (const text of [`x #${"a".repeat(51)}`, `x @${"a".repeat(101)}`, `x @"${"a ".repeat(80)}"`]) {
      expect(parse(text).parts).toEqual([]);
    }
  });

  it("recognises no more tags than a task can have", () => {
    const text = Array.from({ length: 60 }, (_, index) => `#t${index}x`).join(" ");
    const result = parse(`many ${text}`);
    expect(result.tags).toHaveLength(maxTagsPerTask);
    expect(result.title).toContain("#t59x");
  });

  it("does not treat names of object members as words", () => {
    const text = "constructor __proto__ toString 3 constructor in toString valueOf";
    expect(parse(text)).toMatchObject({ title: text, parts: [] });
  });

  // Far longer than anything typed. A fixed limit in milliseconds depends on the
  // runner, so the time is compared with that for a quarter of the input: four
  // times as long for linear code and sixteen times for quadratic code. Below two
  // seconds the ratio is only noise, and quadratic code takes far longer here.
  it.each([
    ["punctuation before a letter", `${",".repeat(200_000)}a`],
    ["one long number", "1".repeat(200_000)],
    ["spaces", `a${" ".repeat(200_000)}b`],
    ["a list of times", "8 und ".repeat(30_000)],
    ["a list of dates", "Montag und ".repeat(20_000)],
    ["deadline words", "bis ".repeat(50_000)],
    ["articles", "für die ".repeat(20_000)],
    ["parts of the day", "heute Abend um 8 abends ".repeat(10_000)],
    ["rules", "alle 2 Wochen montags am 1. jeden Monat ".repeat(5_000)],
    ["connecting words", "um at am on ".repeat(20_000)],
    ["open quotes", '@" '.repeat(50_000)],
    ["a list of weekdays", `jeden ${"Montag, ".repeat(20_000)}`],
    ["many parts", "morgen 14 Uhr #a !1 ".repeat(10_000)],
    ["loose punctuation", " !".repeat(100_000)],
    ["dots", "1.".repeat(100_000)],
    ["dates that end badly", `${"1.1.".repeat(50_000)}x`],
  ])("stays fast with %s", { timeout: 60_000 }, (_, text) => {
    const time = (input: string) => {
      const start = performance.now();
      const result = parse(input);
      return { result, ms: performance.now() - start };
    };
    const quarter = time(text.slice(0, Math.ceil(text.length / 4)));
    const whole = time(text);
    expect(whole.ms).toBeLessThan(Math.max(quarter.ms * 10, 2_000));
    expectValid(whole.result);
  });
});
