import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import de from "../../messages/de.json";
import en from "../../messages/en.json";

import { describeRule, recurrenceText } from "./describe";

const text = (locale: "de" | "en", rule: string, start: string | null) => {
  const messages = { de, en }[locale];
  const t = createTranslator({ locale, messages, namespace: "Recurrence" });
  return recurrenceText(describeRule(rule, start)!, t, locale);
};

describe("describeRule", () => {
  it("returns the parts, with the days of the start", () => {
    expect(describeRule("FREQ=WEEKLY;INTERVAL=2;COUNT=5", "2027-01-01")).toEqual({
      frequency: "WEEKLY",
      interval: 2,
      weekdays: [5],
      day: null,
      date: null,
      end: { type: "count", count: 5 },
    });
    expect(describeRule("FREQ=MONTHLY;UNTIL=20271231", "2027-01-15")).toMatchObject({
      day: 15,
      weekdays: [],
      end: { type: "until", date: "2027-12-31" },
    });
    expect(describeRule("FREQ=HOURLY", "2027-01-15")).toBeNull();
  });

  // 2027-01-01 is a Friday.
  it.each([
    ["FREQ=DAILY", "Täglich", "Daily"],
    ["FREQ=DAILY;INTERVAL=3", "Alle 3 Tage", "Every 3 days"],
    ["FREQ=WEEKLY", "Wöchentlich am Freitag", "Weekly on Friday"],
    [
      "FREQ=WEEKLY;BYDAY=MO,WE,FR",
      "Wöchentlich am Montag, Mittwoch und Freitag",
      "Weekly on Monday, Wednesday and Friday",
    ],
    [
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU",
      "Alle 2 Wochen am Samstag und Sonntag",
      "Every 2 weeks on Saturday and Sunday",
    ],
    ["FREQ=MONTHLY", "Monatlich am 1.", "Monthly on day 1"],
    ["FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=31", "Alle 3 Monate am 31.", "Every 3 months on day 31"],
    ["FREQ=YEARLY", "Jährlich am 1. Januar", "Yearly on 1 January"],
    ["FREQ=YEARLY;INTERVAL=2", "Alle 2 Jahre am 1. Januar", "Every 2 years on 1 January"],
    ["FREQ=DAILY;UNTIL=20270301", "Täglich, bis 01.03.2027", "Daily, until 1 Mar 2027"],
    ["FREQ=DAILY;COUNT=1", "Täglich, insgesamt 1 Mal", "Daily, 1 time in total"],
    ["FREQ=DAILY;COUNT=5", "Täglich, insgesamt 5 Mal", "Daily, 5 times in total"],
  ])("puts %s into words", (rule, german, english) => {
    expect(text("de", rule, "2027-01-01")).toBe(german);
    expect(text("en", rule, "2027-01-01")).toBe(english);
  });

  it.each([
    ["FREQ=WEEKLY", "Wöchentlich", "Weekly"],
    ["FREQ=MONTHLY;INTERVAL=2", "Alle 2 Monate", "Every 2 months"],
    ["FREQ=YEARLY", "Jährlich", "Yearly"],
  ])("puts %s into words without a start", (rule, german, english) => {
    expect(text("de", rule, null)).toBe(german);
    expect(text("en", rule, null)).toBe(english);
  });
});
