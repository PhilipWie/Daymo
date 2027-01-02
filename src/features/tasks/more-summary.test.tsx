// @vitest-environment jsdom
// The line beside "More", in both languages.
import { renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";
import en from "@/messages/en.json";
import { noRepeat, repeatFrom } from "@/lib/recurrence/repeat";

import { useMoreSummary, type Summary } from "./more-summary";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2030-05-10T10:00:00Z"), toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

function line(values: Partial<Summary>, locale: "de" | "en" = "de") {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale={locale} messages={locale === "de" ? de : en} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
  const { result } = renderHook(useMoreSummary, { wrapper });
  return result.current({ date: "", time: "", repeat: noRepeat, notes: "", ...values });
}

const monday = "2030-05-13";

describe("the line beside More", () => {
  it("speaks English", () => {
    const set = { date: monday, time: "17:00", minutes: "60", notes: "x", priority: "high" as const };
    expect(line({ ...set, repeat: repeatFrom("FREQ=WEEKLY") }, "en")).toBe(
      "Mon 13 May, 17:00–18:00 · Notes · Weekly on Monday · Priority: High",
    );
  });

  it.each<[string, Partial<Summary>, string]>([
    ["a whole day", { date: monday }, "Mo., 13. Mai"],
    [
      "several days",
      { date: monday, time: "17:00", endDate: "2030-05-15", endTime: "09:00" },
      "Mo., 13. Mai, 17:00 – Mi., 15. Mai, 09:00",
    ],
    ["past midnight", { date: monday, time: "23:00", minutes: "120" }, "Mo., 13. Mai, 23:00–01:00"],
    [
      "a day or longer",
      { date: monday, time: "17:00", minutes: "1440" },
      "Mo., 13. Mai, 17:00 · 1440 Min.",
    ],
    ["an estimate without a time", { date: monday, minutes: "30" }, "Mo., 13. Mai · 30 Min."],
    ["a time without a date", { time: "17:00" }, "17:00"],
    ["another year", { date: "2031-05-13" }, "Di., 13. Mai 2031"],
    ["half typed input", { date: "275760-01-01", minutes: "x" }, ""],
  ])("shows %s", (_, values, expected) => {
    expect(line(values)).toBe(expected);
  });
});
