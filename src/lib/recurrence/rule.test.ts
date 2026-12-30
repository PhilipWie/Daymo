import { describe, expect, it } from "vitest";

import { formatRule, parseRule, recurrenceRuleSchema } from "./rule";

describe("parseRule", () => {
  it.each([
    ["FREQ=DAILY", "FREQ=DAILY"],
    ["FREQ=DAILY;INTERVAL=3", "FREQ=DAILY;INTERVAL=3"],
    ["FREQ=DAILY;INTERVAL=1", "FREQ=DAILY"],
    ["FREQ=DAILY;INTERVAL=999", "FREQ=DAILY;INTERVAL=999"],
    ["FREQ=WEEKLY", "FREQ=WEEKLY"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE"],
    ["byday=su,mo,su;freq=weekly", "FREQ=WEEKLY;BYDAY=MO,SU"],
    ["FREQ=MONTHLY;BYMONTHDAY=31", "FREQ=MONTHLY;BYMONTHDAY=31"],
    ["FREQ=YEARLY", "FREQ=YEARLY"],
    ["COUNT=999;FREQ=YEARLY", "FREQ=YEARLY;COUNT=999"],
    ["FREQ=DAILY;UNTIL=20280229", "FREQ=DAILY;UNTIL=20280229"],
  ])("stores %s as %s", (input, stored) => {
    const parsed = parseRule(input);

    expect("rule" in parsed && formatRule(parsed.rule)).toBe(stored);
    expect(recurrenceRuleSchema.parse(input)).toBe(stored);
  });

  it.each([
    ["", "syntax"],
    ["daily", "syntax"],
    ["RRULE:FREQ=DAILY", "syntax"],
    ["FREQ=DAILY;", "syntax"],
    ["FREQ=DAILY;FREQ=DAILY", "syntax"],
    ["INTERVAL=2", "syntax"],
    [`FREQ=WEEKLY;BYDAY=${"MO,".repeat(100)}MO`, "syntax"],
    ["FREQ=DAILY\nRRULE:FREQ=SECONDLY", "syntax"],
    ["FREQ=HOURLY", "frequency"],
    ["FREQ=SECONDLY", "frequency"],
    ["FREQ=DAILY;INTERVAL=0", "interval"],
    ["FREQ=DAILY;INTERVAL=1000", "interval"],
    ["FREQ=DAILY;INTERVAL=-1", "interval"],
    ["FREQ=DAILY;INTERVAL=1.5", "interval"],
    ["FREQ=DAILY;INTERVAL=", "interval"],
    ["FREQ=WEEKLY;BYDAY=2MO", "weekdays"],
    ["FREQ=WEEKLY;BYDAY=-1FR", "weekdays"],
    ["FREQ=WEEKLY;BYDAY=", "weekdays"],
    ["FREQ=MONTHLY;BYMONTHDAY=0", "month_day"],
    ["FREQ=MONTHLY;BYMONTHDAY=32", "month_day"],
    ["FREQ=MONTHLY;BYMONTHDAY=-1", "month_day"],
    ["FREQ=MONTHLY;BYMONTHDAY=1,15", "month_day"],
    ["FREQ=DAILY;BYDAY=MO", "part_not_for_frequency"],
    ["FREQ=MONTHLY;BYDAY=MO", "part_not_for_frequency"],
    ["FREQ=YEARLY;BYMONTHDAY=1", "part_not_for_frequency"],
    ["FREQ=DAILY;UNTIL=20270229", "until"],
    ["FREQ=DAILY;UNTIL=00000101", "until"],
    ["FREQ=DAILY;UNTIL=20270101T000000Z", "until"],
    ["FREQ=DAILY;COUNT=0", "count"],
    ["FREQ=DAILY;COUNT=1000", "count"],
    ["FREQ=DAILY;COUNT=2;UNTIL=20270101", "count_and_until"],
    ["FREQ=DAILY;BYSETPOS=1", "unsupported_part"],
    ["FREQ=WEEKLY;WKST=SU", "unsupported_part"],
    ["FREQ=YEARLY;BYMONTH=2", "unsupported_part"],
  ])("rejects %j with %s", (input, problem) => {
    expect(parseRule(input)).toEqual({ problem });
    expect(recurrenceRuleSchema.safeParse(input).success).toBe(false);
  });
});
