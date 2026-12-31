// The subset of RFC 5545 rules that Daymo accepts, and its one stored form:
// FREQ[;INTERVAL][;BYDAY|;BYMONTHDAY][;UNTIL|;COUNT], in this order, without
// INTERVAL=1. The limits also bound every calculation with a rule.
import { z } from "zod";

import type { PlainDate } from "../format";

export const frequencies = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
export type Frequency = (typeof frequencies)[number];

/** Monday first: the position plus one is the ISO weekday. */
export const weekdayCodes = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

export const maxInterval = 999;
export const maxCount = 999;
const maxRuleLength = 200;

export type RecurrenceRule = {
  frequency: Frequency;
  interval: number;
  /** ISO weekdays, sorted, only for weekly rules. Empty: the day of the start. */
  weekdays: number[];
  /** Only for monthly rules. Null: the day of the start. */
  monthDay: number | null;
  /** The last possible date, or null. Never together with `count`. */
  until: PlainDate | null;
  /** The number of occurrences, counted from the start, or null. */
  count: number | null;
};

export type RuleProblem =
  /** Not `NAME=value` parts joined by `;`, a part twice, no FREQ or too long. */
  | "syntax"
  /** A part such as BYSETPOS or WKST. */
  | "unsupported_part"
  | "frequency"
  | "interval"
  /** BYDAY is not a list of MO to SU. Ordinals such as 2MO are not accepted. */
  | "weekdays"
  /** BYMONTHDAY is not one day from 1 to 31. */
  | "month_day"
  /** BYDAY without WEEKLY, or BYMONTHDAY without MONTHLY. */
  | "part_not_for_frequency"
  /** UNTIL is not a date `YYYYMMDD`. */
  | "until"
  | "count"
  | "count_and_until";

export type ParsedRule = { rule: RecurrenceRule } | { problem: RuleProblem };

const upTo = (max: number) =>
  z
    .string()
    .regex(/^[1-9]\d{0,3}$/)
    .transform(Number)
    .pipe(z.int().max(max));

const untilDate = z
  .string()
  .regex(/^\d{8}$/)
  .transform((value) => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`)
  .pipe(z.iso.date().refine((value) => !value.startsWith("0000")));

const weekdayList = z
  .string()
  .transform((value) => value.split(","))
  .pipe(z.array(z.enum(weekdayCodes)))
  .transform((codes) =>
    [...new Set(codes.map((code) => weekdayCodes.indexOf(code) + 1))].sort((a, b) => a - b),
  );

const partsSchema = z.strictObject({
  FREQ: z.enum(frequencies),
  INTERVAL: upTo(maxInterval).optional(),
  BYDAY: weekdayList.optional(),
  BYMONTHDAY: upTo(31).optional(),
  UNTIL: untilDate.optional(),
  COUNT: upTo(maxCount).optional(),
});

const problems: Record<string, RuleProblem> = {
  FREQ: "frequency",
  INTERVAL: "interval",
  BYDAY: "weekdays",
  BYMONTHDAY: "month_day",
  UNTIL: "until",
  COUNT: "count",
};

/** Reads a rule in any order and case of its parts. */
export function parseRule(text: string): ParsedRule {
  if (text.length > maxRuleLength) return { problem: "syntax" };
  const parts = new Map<string, string>();
  for (const part of text.toUpperCase().split(";")) {
    const found = /^([A-Z]+)=([^=]*)$/.exec(part);
    if (!found || parts.has(found[1]!)) return { problem: "syntax" };
    parts.set(found[1]!, found[2]!);
  }
  if (!parts.has("FREQ")) return { problem: "syntax" };

  const result = partsSchema.safeParse(Object.fromEntries(parts));
  if (!result.success) {
    const issue = result.error.issues[0]!;
    if (issue.code === "unrecognized_keys") return { problem: "unsupported_part" };
    return { problem: problems[String(issue.path[0])]! };
  }
  const { FREQ, INTERVAL, BYDAY, BYMONTHDAY, UNTIL, COUNT } = result.data;
  if ((BYDAY && FREQ !== "WEEKLY") || (BYMONTHDAY && FREQ !== "MONTHLY")) {
    return { problem: "part_not_for_frequency" };
  }
  if (UNTIL && COUNT) return { problem: "count_and_until" };
  return {
    rule: {
      frequency: FREQ,
      interval: INTERVAL ?? 1,
      weekdays: BYDAY ?? [],
      monthDay: BYMONTHDAY ?? null,
      until: UNTIL ?? null,
      count: COUNT ?? null,
    },
  };
}

/** The stored form of a rule. */
export function formatRule(rule: RecurrenceRule): string {
  const { frequency, interval, weekdays, monthDay, until, count } = rule;
  const parts = [`FREQ=${frequency}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (weekdays.length > 0) {
    parts.push(`BYDAY=${weekdays.map((day) => weekdayCodes[day - 1]).join(",")}`);
  }
  if (monthDay !== null) parts.push(`BYMONTHDAY=${monthDay}`);
  if (until !== null) parts.push(`UNTIL=${until.replaceAll("-", "")}`);
  if (count !== null) parts.push(`COUNT=${count}`);
  return parts.join(";");
}

/** Returns the stored form. A failure carries `params.recurrence`, a `RuleProblem`. */
export const recurrenceRuleSchema = z.string().transform((value, context) => {
  const parsed = parseRule(value);
  if ("rule" in parsed) return formatRule(parsed.rule);
  context.addIssue({ code: "custom", params: { recurrence: parsed.problem } });
  return z.NEVER;
});
