import { describe, expect, it } from "vitest";

import { parseRule } from "@/lib/recurrence/rule";

import {
  changedValues,
  checkDraft,
  emptyDraft,
  isChanged,
  rebase,
  restartable,
  type Draft,
} from "./draft";
import { noRepeat, repeatFrom, ruleOf, type Repeat } from "@/lib/recurrence/repeat";

const custom = (values: Partial<Repeat>): Repeat => ({ ...noRepeat, mode: "custom", ...values });
const draft = (values: Partial<Draft>): Draft => ({
  ...emptyDraft,
  title: "Water the plants",
  dueDate: "2031-01-31",
  ...values,
});

describe("rule and form", () => {
  it.each([
    // What the quick add parser writes.
    ["FREQ=DAILY", "daily"],
    ["FREQ=DAILY;INTERVAL=3", "custom"],
    ["FREQ=WEEKLY", "weekly"],
    ["FREQ=WEEKLY;BYDAY=MO", "custom"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "custom"],
    ["FREQ=MONTHLY", "monthly"],
    ["FREQ=MONTHLY;BYMONTHDAY=31", "custom"],
    ["FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1", "custom"],
    ["FREQ=YEARLY", "yearly"],
    ["FREQ=YEARLY;INTERVAL=2", "custom"],
    // The ends.
    ["FREQ=DAILY;UNTIL=20311231", "custom"],
    ["FREQ=MONTHLY;COUNT=12", "custom"],
  ])("%s", (rule, mode) => {
    const form = repeatFrom(rule);
    expect(form.mode).toBe(mode);
    expect(ruleOf(form)).toBe(rule);
  });

  it("keeps a rule that it cannot show", () => {
    const form = repeatFrom("FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO");
    expect(form.mode).toBe("other");
    expect(ruleOf(form)).toBe("FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO");
  });

  it("leaves out what does not belong to the chosen unit", () => {
    const form = custom({ unit: "DAILY", weekdays: [1], monthDay: "5", until: "2031-01-01" });
    expect(ruleOf(form)).toBe("FREQ=DAILY");
  });

  it.each([
    [{ interval: "" }, "every"],
    [{ interval: "0" }, "every"],
    [{ interval: "1000" }, "every"],
    [{ interval: "1.5" }, "every"],
    [{ unit: "MONTHLY" as const, monthDay: "32" }, "monthDay"],
    [{ end: "until" as const }, "until"],
    [{ end: "count" as const, count: "0" }, "count"],
  ])("explains %o at its field", (values, field) => {
    const repeat = custom(values);
    expect("problem" in parseRule(ruleOf(repeat)!)).toBe(true);
    expect(Object.keys(checkDraft(draft({ repeat })))).toEqual([field]);
  });

  it("asks for a date", () => {
    const repeat = repeatFrom("FREQ=DAILY");
    expect(checkDraft(draft({ repeat, dueDate: "" }))).toEqual({ dueDate: "repeatWithoutDate" });
  });
});

describe("the repetition in the draft", () => {
  const stored = draft({ repeat: repeatFrom("FREQ=WEEKLY") });

  it("counts as its rule, not as the hidden fields", () => {
    const same = { ...stored, repeat: { ...stored.repeat, interval: "7" } };
    expect(isChanged(stored, same)).toBe(false);
    expect(changedValues(stored, same).input).toEqual({});
  });

  it("is sent when the rule changes, and goes with the date", () => {
    const monthly = { ...stored, repeat: repeatFrom("FREQ=MONTHLY") };
    expect(changedValues(stored, monthly)).toEqual({
      input: { recurrenceRule: "FREQ=MONTHLY" },
      view: { recurrenceRule: "FREQ=MONTHLY", recurrenceStart: "2031-01-31" },
    });
    const none = { ...stored, dueDate: "", repeat: noRepeat };
    expect(changedValues(stored, none).input).toMatchObject({
      dueDate: null,
      recurrenceRule: null,
    });
  });

  it("keeps what the user chose over a change elsewhere", () => {
    const mine = { ...stored, repeat: repeatFrom("FREQ=DAILY") };
    const theirs = { ...stored, title: "Water the garden" };
    expect(rebase(stored, mine, theirs)).toEqual({ ...theirs, repeat: mine.repeat });
    expect(rebase(stored, mine, { ...theirs, dueDate: "" }).repeat).toEqual(noRepeat);
  });
});

describe("an end before the start", () => {
  const repeat = custom({ unit: "DAILY", end: "until", until: "2031-02-10" });
  const saved = draft({ repeat });

  it("is found before asking the server", () => {
    expect(checkDraft(draft({ repeat, dueDate: "2031-03-01" }))).toEqual({
      until: "endsBeforeStart",
    });
  });

  it("is fine for a saved task that is only postponed", () => {
    const postponed = { ...saved, dueDate: "2031-03-01" };
    expect(checkDraft(postponed, [], saved)).toEqual({});
    expect(checkDraft({ ...postponed, restart: true }, [], saved)).toEqual({
      until: "endsBeforeStart",
    });
  });
});

describe("starting the series again", () => {
  const saved = draft({ repeat: repeatFrom("FREQ=YEARLY") });
  const corrected = { ...saved, dueDate: "2031-02-01" };

  it("is offered when the date changes and the rule stays", () => {
    expect(restartable(saved, corrected)).toBe(true);
    expect(restartable(saved, saved)).toBe(false);
    expect(restartable(saved, { ...corrected, repeat: repeatFrom("FREQ=DAILY") })).toBe(false);
    expect(restartable({ ...saved, repeat: noRepeat }, { ...corrected, repeat: noRepeat })).toBe(
      false,
    );
  });

  it("is sent only when chosen and offered", () => {
    expect(changedValues(saved, corrected).input).not.toHaveProperty("restartSeries");
    expect(changedValues(saved, { ...corrected, restart: true })).toMatchObject({
      input: { dueDate: "2031-02-01", restartSeries: true },
      view: { recurrenceStart: "2031-02-01" },
    });
    expect(changedValues(saved, { ...saved, restart: true }).input).toEqual({});
  });

  it("is still sent when the task turns out to have the date already", () => {
    const mine = { ...corrected, restart: true };
    // As after an attempt that saved the date but whose answer was lost.
    expect(changedValues(corrected, mine).input).toEqual({});
    expect(changedValues(corrected, mine, [], [], true).input).toEqual({ restartSeries: true });
  });

  it("stays chosen over a change elsewhere", () => {
    const mine = { ...corrected, restart: true };
    expect(rebase(saved, mine, { ...saved, title: "Water the garden" }).restart).toBe(true);
  });
});
