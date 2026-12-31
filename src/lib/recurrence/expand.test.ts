import { afterEach, describe, expect, it, vi } from "vitest";

import { addDays, daysBetween, isoWeekday } from "./dates";
import { nextDueDate, occurrenceFrom, occurrencesBetween } from "./expand";
import { parseRule, weekdayCodes, type RecurrenceRule } from "./rule";

/** The due dates that follow, each completed on its due date. */
function series(rule: string, start: string, steps: number) {
  const dates: (string | null)[] = [];
  let dueDate: string | null = start;
  while (dates.length < steps && dueDate) {
    dueDate = nextDueDate({ rule, start, dueDate, today: dueDate });
    dates.push(dueDate);
  }
  return dates;
}

afterEach(() => vi.unstubAllEnvs());

describe("the dates of a series", () => {
  // 2027-01-01 is a Friday.
  it.each([
    ["FREQ=DAILY", "2027-12-30", ["2027-12-31", "2028-01-01"]],
    ["FREQ=DAILY;INTERVAL=3", "2028-02-27", ["2028-03-01", "2028-03-04"]],
    ["FREQ=WEEKLY", "2027-01-01", ["2027-01-08", "2027-01-15"]],
    ["FREQ=WEEKLY;BYDAY=MO,WE", "2027-01-04", ["2027-01-06", "2027-01-11"]],
    // Every second week, counted from the week of the start, across the new year.
    [
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE",
      "2027-12-20",
      ["2027-12-22", "2028-01-03", "2028-01-05", "2028-01-17"],
    ],
    [
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,SU",
      "2026-12-25",
      ["2026-12-27", "2027-01-08", "2027-01-10"],
    ],
    // Months without the day are skipped.
    ["FREQ=MONTHLY", "2027-01-31", ["2027-03-31", "2027-05-31", "2027-07-31", "2027-08-31"]],
    ["FREQ=MONTHLY;BYMONTHDAY=31", "2027-10-31", ["2027-12-31", "2028-01-31", "2028-03-31"]],
    ["FREQ=MONTHLY;BYMONTHDAY=29", "2027-01-29", ["2027-03-29"]],
    ["FREQ=MONTHLY;BYMONTHDAY=29", "2028-01-29", ["2028-02-29"]],
    ["FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15", "2027-12-15", ["2028-02-15"]],
    ["FREQ=YEARLY", "2027-03-01", ["2028-03-01"]],
    ["FREQ=YEARLY", "2028-02-29", ["2032-02-29", "2036-02-29"]],
    ["FREQ=YEARLY", "2096-02-29", ["2104-02-29"]],
  ])("of %s from %s", (rule, start, dates) => {
    expect(series(rule, start, dates.length)).toEqual(dates);
  });

  it.each([
    ["FREQ=DAILY;COUNT=3", "2027-01-01", ["2027-01-02", "2027-01-03", null]],
    ["FREQ=DAILY;COUNT=1", "2027-01-01", [null]],
    ["FREQ=DAILY;UNTIL=20270103", "2027-01-01", ["2027-01-02", "2027-01-03", null]],
    // The start counts, also if it is not one of the days.
    ["FREQ=WEEKLY;BYDAY=MO;COUNT=3", "2027-01-05", ["2027-01-11", "2027-01-18", null]],
    ["FREQ=MONTHLY;BYMONTHDAY=1;COUNT=2", "2027-01-15", ["2027-02-01", null]],
    // 2027-02-29 does not exist, so it does not count.
    ["FREQ=MONTHLY;BYMONTHDAY=29;COUNT=3", "2027-01-29", ["2027-03-29", "2027-04-29", null]],
  ])("ends with %s from %s", (rule, start, dates) => {
    expect(series(rule, start, dates.length)).toEqual(dates);
  });

  it.each([
    // [what, rule, start, due, today, next]
    [
      "postponed: the series does not move",
      "FREQ=WEEKLY",
      "2027-01-04",
      "2027-01-07",
      "2027-01-07",
      "2027-01-11",
    ],
    [
      "postponed beyond the next date",
      "FREQ=WEEKLY",
      "2027-01-04",
      "2027-01-13",
      "2027-01-13",
      "2027-01-18",
    ],
    [
      "early: not the same date again",
      "FREQ=WEEKLY",
      "2027-01-04",
      "2027-01-11",
      "2027-01-08",
      "2027-01-18",
    ],
    [
      "long overdue: one occurrence, today",
      "FREQ=DAILY",
      "2027-01-01",
      "2027-01-01",
      "2027-06-15",
      "2027-06-15",
    ],
    [
      "long overdue: the next date after today",
      "FREQ=WEEKLY",
      "2027-01-04",
      "2027-01-04",
      "2027-06-15",
      "2027-06-21",
    ],
    [
      "overdue keeps the phase of INTERVAL",
      "FREQ=DAILY;INTERVAL=10",
      "2027-01-01",
      "2027-01-01",
      "2027-01-25",
      "2027-01-31",
    ],
    [
      "skipped dates count",
      "FREQ=DAILY;COUNT=10",
      "2027-01-01",
      "2027-01-01",
      "2027-01-10",
      "2027-01-10",
    ],
    [
      "all dates of COUNT have passed",
      "FREQ=DAILY;COUNT=10",
      "2027-01-01",
      "2027-01-01",
      "2027-01-11",
      null,
    ],
    [
      "UNTIL has passed",
      "FREQ=DAILY;UNTIL=20270110",
      "2027-01-01",
      "2027-01-01",
      "2027-01-11",
      null,
    ],
    ["due before the start", "FREQ=WEEKLY", "2027-01-11", "2027-01-05", "2027-01-05", "2027-01-11"],
  ])("%s", (_, rule, start, dueDate, today, next) => {
    expect(nextDueDate({ rule, start, dueDate, today })).toBe(next);
  });

  it.each(["Pacific/Kiritimati", "Pacific/Pago_Pago", "Europe/Berlin", "America/Santiago"])(
    "does not depend on the time zone %s of the server",
    (zone) => {
      vi.stubEnv("TZ", zone);

      // Across the daylight saving changes of March and October.
      expect(series("FREQ=DAILY", "2027-03-27", 2)).toEqual(["2027-03-28", "2027-03-29"]);
      expect(series("FREQ=WEEKLY", "2027-10-25", 2)).toEqual(["2027-11-01", "2027-11-08"]);
      expect(series("FREQ=DAILY;UNTIL=20270906", "2027-09-04", 3)).toEqual([
        "2027-09-05",
        "2027-09-06",
        null,
      ]);
    },
  );
});

/** The same rules, read day by day, as a check on the library. */
function byDay(rule: RecurrenceRule, start: string, from: string): string | null {
  const month = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  const matches = (date: string) => {
    const every = (distance: number) => distance % rule.interval === 0;
    switch (rule.frequency) {
      case "DAILY":
        return every(daysBetween(start, date));
      case "WEEKLY": {
        const monday = (of: string) => daysBetween("2001-01-01", of) - (isoWeekday(of) - 1);
        const days = rule.weekdays.length ? rule.weekdays : [isoWeekday(start)];
        return days.includes(isoWeekday(date)) && every((monday(date) - monday(start)) / 7);
      }
      case "MONTHLY":
        return (
          Number(date.slice(8)) === (rule.monthDay ?? Number(start.slice(8))) &&
          every(month(date) - month(start))
        );
      case "YEARLY":
        return date.slice(5) === start.slice(5) && every((month(date) - month(start)) / 12);
    }
  };
  let count = 0;
  for (let date = start; date < "2060"; date = addDays(date, 1)!) {
    if (date !== start && !matches(date)) continue;
    count += 1;
    if ((rule.count && count > rule.count) || (rule.until && date > rule.until)) return null;
    if (date >= from) return date;
  }
  return null;
}

describe("compared with a day-by-day reading", () => {
  it("agrees for many rules, starts and dates", () => {
    let seed = 1;
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    const pick = <T>(values: T[]) => values[random(values.length)]!;
    for (let round = 0; round < 400; round++) {
      const frequency = pick(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]);
      const parts = [`FREQ=${frequency}`, `INTERVAL=${1 + random(4)}`];
      if (frequency === "WEEKLY" && random(3)) {
        parts.push(`BYDAY=${pick([...weekdayCodes])},${pick([...weekdayCodes])}`);
      }
      if (frequency === "MONTHLY" && random(3)) parts.push(`BYMONTHDAY=${pick([1, 29, 30, 31])}`);
      const start = pick([
        "2027-01-31",
        "2027-12-29",
        "2028-02-29",
        addDays("2027-01-01", random(800))!,
      ]);
      const end = random(3);
      if (end === 1) parts.push(`COUNT=${1 + random(20)}`);
      if (end === 2) parts.push(`UNTIL=${addDays(start, random(900))!.replaceAll("-", "")}`);
      const rule = parts.join(";");
      const from = addDays(start, random(1200))!;

      const parsed = parseRule(rule) as { rule: RecurrenceRule };
      expect(occurrenceFrom(rule, start, from), `${rule} ${start} ${from}`).toBe(
        byDay(parsed.rule, start, from),
      );
    }
  });
});

describe("the bounds", () => {
  it.each([
    ["FREQ=DAILY", "0001-01-01", "9998-01-01", "9998-01-01"],
    ["FREQ=WEEKLY;BYDAY=MO,TU", "0001-01-01", "9998-01-01", "9998-01-05"],
    ["FREQ=WEEKLY;INTERVAL=999;BYDAY=MO", "0001-01-01", "9998-01-01", null],
    ["FREQ=MONTHLY;BYMONTHDAY=31", "0001-01-01", "9998-01-01", "9998-01-31"],
    ["FREQ=DAILY;INTERVAL=999;COUNT=999", "0001-01-01", "9998-01-01", null],
    ["FREQ=YEARLY", "0004-02-29", "9997-01-01", null],
    ["FREQ=YEARLY;INTERVAL=999", "9500-01-01", "9500-01-02", null],
    // February never has a 31st.
    ["FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=31", "2027-02-01", "2027-02-02", null],
    ["FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=30;COUNT=999", "2027-02-01", "2027-02-02", null],
  ])("answers %s from %s", (rule, start, from, date) => {
    expect(occurrenceFrom(rule, start, from)).toBe(date);
  });

  it("has nothing after the year 9999", () => {
    const last = "9999-12-31";
    expect(nextDueDate({ rule: "FREQ=DAILY", start: last, dueDate: last, today: last })).toBeNull();
    expect(addDays(last, 1)).toBeNull();
  });

  it("does not expand a rule outside the subset", () => {
    expect(() => occurrenceFrom("FREQ=SECONDLY", "2027-01-01", "2027-01-01")).toThrow();
  });
});

describe("occurrencesBetween", () => {
  // The same dates, one after the other.
  function stepped(rule: string, start: string, from: string, to: string) {
    const dates: string[] = [];
    let next = occurrenceFrom(rule, start, from);
    while (next && next <= to) {
      dates.push(next);
      next = occurrenceFrom(rule, start, addDays(next, 1)!);
    }
    return dates;
  }

  it.each([
    ["FREQ=DAILY;INTERVAL=3", "2026-01-31"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR", "2026-01-07"],
    ["FREQ=WEEKLY;BYDAY=MO;COUNT=60", "2026-01-07"],
    ["FREQ=MONTHLY;BYMONTHDAY=31", "2026-02-10"],
    ["FREQ=MONTHLY;INTERVAL=5", "2026-01-31"],
    ["FREQ=MONTHLY;COUNT=20", "2026-01-29"],
    ["FREQ=YEARLY", "2024-02-29"],
    ["FREQ=DAILY;UNTIL=20270315", "2027-03-01"],
  ])("says what stepping says for %s", (rule, start) => {
    for (const [from, to] of [
      ["2026-01-01", "2026-04-10"],
      ["2027-02-01", "2027-05-10"],
      ["2031-12-01", "2032-03-09"],
    ] as const) {
      expect(occurrencesBetween(rule, start, from, to)).toEqual(stepped(rule, start, from, to));
    }
  });

  it("counts the start, also one that does not match the rule", () => {
    const rule = "FREQ=WEEKLY;BYDAY=MO;COUNT=3";
    // A Wednesday.
    expect(occurrencesBetween(rule, "2026-06-03", "2026-01-01", "2026-12-31")).toEqual([
      "2026-06-03",
      "2026-06-08",
      "2026-06-15",
    ]);
  });

  it("ends a rule that never matches again", () => {
    const rule = "FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=31";
    expect(occurrencesBetween(rule, "2026-02-28", "2026-01-01", "2026-04-10")).toEqual([
      "2026-02-28",
    ]);
    expect(occurrencesBetween(rule, "2026-02-28", "2999-01-01", "2999-04-10")).toEqual([]);
  });

  // The limit is far above what it takes, about a millisecond each.
  it("reads a range long after the start quickly", () => {
    const cases = [
      ["FREQ=DAILY", "1900-01-01", 100],
      ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "1900-01-01", 72],
      ["FREQ=MONTHLY;BYMONTHDAY=31", "1900-01-31", 2],
      ["FREQ=DAILY;COUNT=999", "1900-01-01", 0],
      ["FREQ=MONTHLY;BYMONTHDAY=31;COUNT=999", "1900-01-31", 0],
      ["FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=31", "1900-02-28", 0],
    ] as const;
    occurrencesBetween("FREQ=DAILY", "2026-01-01", "2026-01-01", "2026-01-02");
    for (const [rule, start, count] of cases) {
      const before = performance.now();
      const found = occurrencesBetween(rule, start, "2999-01-01", "2999-04-10");
      expect(performance.now() - before, rule).toBeLessThan(250);
      expect(found, rule).toHaveLength(count);
    }
  });
});

describe("long ranges", () => {
  // The dates of a rule, one period after the other.
  function calculated(text: string, start: string, to: string) {
    const { frequency, interval, weekdays, monthDay, count } = (
      parseRule(text) as { rule: RecurrenceRule }
    ).rule;
    const [year, month, day] = start.split("-").map(Number) as [number, number, number];
    const dayOf = (y: number, m: number, d: number) => {
      const date = new Date(Date.UTC(2000, 0, 1));
      date.setUTCFullYear(y, m, d);
      return date;
    };
    const text10 = (date: Date) => date.toISOString().slice(0, 10);
    const inPeriod = (index: number): { begin: string; dates: string[] } => {
      const step = index * interval;
      if (frequency === "DAILY" || frequency === "WEEKLY") {
        const size = frequency === "DAILY" ? 1 : 7;
        const offset = frequency === "DAILY" ? 0 : isoWeekday(start) - 1;
        const begin = addDays(start, step * size - offset)!;
        const days = weekdays.length > 0 ? weekdays : [offset + 1];
        const dates =
          frequency === "DAILY" ? [begin] : days.map((weekday) => addDays(begin, weekday - 1)!);
        return { begin, dates };
      }
      const [y, m] =
        frequency === "YEARLY" ? [year + step, month - 1] : [year, month - 1 + step];
      const date = dayOf(y, m, monthDay ?? day);
      // Such as 31 April: there is no date in this month.
      const exists = date.getUTCDate() === (monthDay ?? day);
      return { begin: text10(dayOf(y, m, 1)), dates: exists ? [text10(date)] : [] };
    };
    const dates = [start];
    for (let index = 0; ; index += 1) {
      const { begin, dates: found } = inPeriod(index);
      if (begin > to) return dates;
      for (const date of found) {
        if (date > start && date <= to && (!count || dates.length < count)) dates.push(date);
      }
      if (count && dates.length >= count) return dates;
    }
  }

  const rules = [
    "FREQ=DAILY",
    "FREQ=WEEKLY",
    "FREQ=WEEKLY;BYDAY=MO,FR",
    "FREQ=MONTHLY",
    "FREQ=MONTHLY;BYMONTHDAY=31",
    "FREQ=YEARLY",
  ].flatMap((rule) =>
    [1, 2, 7, 12, 999].map((interval) => (interval > 1 ? `${rule};INTERVAL=${interval}` : rule)),
  );

  it.each(rules)("reads all dates of %s", (rule) => {
    for (const start of ["2024-02-29", "2026-01-31", "2027-12-29"]) {
      // Far more than one window of days and of weeks.
      const to = "2130-12-31";
      const all = calculated(rule, start, to);
      expect(occurrencesBetween(rule, start, start, to), start).toEqual(all);
      // Far after the start, as a list and as the next one.
      const from = "2101-05-17";
      const later = all.filter((date) => date >= from);
      expect(occurrencesBetween(rule, start, from, to), start).toEqual(later);
      const next = later[0] ?? occurrenceFrom(rule, start, addDays(to, 1)!);
      expect(occurrenceFrom(rule, start, from), start).toBe(next);
      const counted = `${rule};COUNT=999`;
      expect(occurrencesBetween(counted, start, start, to), counted).toEqual(
        calculated(counted, start, to),
      );
    }
  });

  it("does not take the limit of the library for the end of a range", () => {
    const found = occurrencesBetween("FREQ=DAILY", "2026-01-01", "2026-01-01", "2060-01-01");
    expect(found).toHaveLength(daysBetween("2026-01-01", "2060-01-01") + 1);
  });
});
