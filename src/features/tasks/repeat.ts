// The repetition as the form holds it, and its way to the stored rule and back.
import {
  formatRule,
  parseRule,
  weekdayCodes,
  type Frequency,
  type RuleProblem,
} from "@/lib/recurrence/rule";

export const presets = ["daily", "weekly", "monthly", "yearly"] as const;
type Preset = (typeof presets)[number];

export type Repeat = {
  /** `other` is a stored rule that the form cannot show. */
  mode: "never" | Preset | "custom" | "other";
  // The fields of `custom`, as typed.
  unit: Frequency;
  interval: string;
  /** ISO weekdays of a weekly rule. None means the day of the due date. */
  weekdays: number[];
  /** Empty means the day of the due date. */
  monthDay: string;
  end: "never" | "until" | "count";
  until: string;
  count: string;
  /** The rule of `other`. */
  stored: string;
};

export const noRepeat: Repeat = {
  mode: "never",
  unit: "WEEKLY",
  interval: "1",
  weekdays: [],
  monthDay: "",
  end: "never",
  until: "",
  count: "",
  stored: "",
};

const presetRule = (preset: Preset) => `FREQ=${preset.toUpperCase()}`;

/** The form for a stored rule, or for one that quick add has read. */
export function repeatFrom(text: string | null | undefined): Repeat {
  if (!text) return noRepeat;
  const parsed = parseRule(text);
  if (!("rule" in parsed)) return { ...noRepeat, mode: "other", stored: text };
  const { frequency, interval, weekdays, monthDay, until, count } = parsed.rule;
  const preset = presets.find((name) => presetRule(name) === formatRule(parsed.rule));
  const filled: Repeat = {
    ...noRepeat,
    mode: preset ?? "custom",
    unit: frequency,
    interval: String(interval),
    weekdays,
    monthDay: monthDay === null ? "" : String(monthDay),
    end: until ? "until" : count ? "count" : "never",
    until: until ?? "",
    count: count === null ? "" : String(count),
  };
  return filled;
}

/**
 * The rule of the form in its stored form, or null for no repetition. Input that
 * is not valid comes out as a rule that `parseRule` rejects.
 */
export function ruleOf(repeat: Repeat): string | null {
  const { mode, unit, interval, weekdays, monthDay, end, until, count, stored } = repeat;
  if (mode === "never") return null;
  if (mode === "other") return stored;
  if (mode !== "custom") return presetRule(mode);
  const parts = [`FREQ=${unit}`, `INTERVAL=${interval.trim()}`];
  if (unit === "WEEKLY" && weekdays.length > 0) {
    const days = [...weekdays].sort((a, b) => a - b);
    parts.push(`BYDAY=${days.map((day) => weekdayCodes[day - 1]).join(",")}`);
  }
  if (unit === "MONTHLY" && monthDay.trim()) parts.push(`BYMONTHDAY=${monthDay.trim()}`);
  if (end === "until") parts.push(`UNTIL=${until.replaceAll("-", "")}`);
  if (end === "count") parts.push(`COUNT=${count.trim()}`);
  const text = parts.join(";");
  const parsed = parseRule(text);
  return "rule" in parsed ? formatRule(parsed.rule) : text;
}

/** The field of the form where a rejected rule is explained. */
export function fieldOfProblem(problem: RuleProblem) {
  const fields = {
    interval: "every",
    weekdays: "weekdays",
    month_day: "monthDay",
    until: "until",
    count: "count",
  } as const;
  return fields[problem as keyof typeof fields] ?? "repeat";
}
