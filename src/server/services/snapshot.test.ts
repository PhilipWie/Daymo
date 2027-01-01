import { describe, expect, it } from "vitest";

import { maxExceptionText, settledCompletions } from "./series";
import { touchedOnly } from "./snapshot";

const exam = { title: "Exam" };
const off = { cancelled: true };

describe("what an audit row stores of fields by keys", () => {
  it("keeps only the dates that were changed, added or removed", () => {
    const state = (exceptions: object) => ({ title: "A", exceptions });
    const before = state({ "2026-03-02": off, "2026-03-09": exam, "2026-03-16": off });
    const after = state({ "2026-03-02": off, "2026-03-09": off, "2026-03-23": off });
    expect(touchedOnly(before, after)).toEqual({
      before: { title: "A", exceptions: { "2026-03-09": exam, "2026-03-16": off } },
      after: { title: "A", exceptions: { "2026-03-09": off, "2026-03-23": off } },
    });
    // What was given stays as it is.
    expect(Object.keys(before.exceptions)).toHaveLength(3);
  });

  it("stores no dates if none changed, also in another order of the keys", () => {
    const before = { exceptions: { "2026-03-02": { title: "A", notes: "B" } } };
    const after = { exceptions: { "2026-03-02": { notes: "B", title: "A" } } };
    expect(touchedOnly(before, after)).toEqual({
      before: { exceptions: {} },
      after: { exceptions: {} },
    });
  });

  it("keeps a state that stands alone whole", () => {
    const state = { exceptions: { "2026-03-02": off } };
    expect(touchedOnly(null, state)).toEqual({ before: null, after: state });
    expect(touchedOnly(state, null)).toEqual({ before: state, after: null });
  });

  it("adds no field to items without one", () => {
    expect(touchedOnly({ title: "A" }, { title: "B" })).toStrictEqual({
      before: { title: "A" },
      after: { title: "B" },
    });
  });

  describe("of more text than the limit, from before there was one", () => {
    const long = { notes: "n".repeat(maxExceptionText) };
    const before = { exceptions: { "2026-03-02": long, "2026-03-09": exam } };

    it("keeps all dates if the text got shorter, which undo has to know", () => {
      const after = { exceptions: { "2026-03-02": long } };
      expect(touchedOnly(before, after)).toEqual({ before, after });
    });

    it("keeps only the touched dates else", () => {
      expect(touchedOnly(before, { ...before, title: "New" })).toEqual({
        before: { exceptions: {} },
        after: { title: "New", exceptions: {} },
      });
      const after = { exceptions: { ...before.exceptions, "2026-03-16": off } };
      expect(touchedOnly(before, after)).toEqual({
        before: { exceptions: {} },
        after: { exceptions: { "2026-03-16": off } },
      });
    });
  });
});

describe("what is completed after a change of an event", () => {
  const at = "2026-03-16T10:00:00.000Z";
  const settle = (given: Partial<Parameters<typeof settledCompletions>[0]>) =>
    settledCompletions({
      recurrenceRule: "FREQ=WEEKLY",
      start: "2026-03-16",
      exceptions: {},
      completedAt: null,
      completions: {},
      ...given,
    });

  it("gives the completion of a single event to the first occurrence", () => {
    expect(settle({ completedAt: at })).toEqual({
      completedAt: null,
      completions: { "2026-03-16": at },
    });
  });

  it("gives the event the completion on the start date, and no other", () => {
    const completions = { "2026-03-16": at, "2026-03-23": at };
    expect(settle({ recurrenceRule: null, completions })).toEqual({
      completedAt: at,
      completions: {},
    });
    expect(settle({ recurrenceRule: null, start: "2026-03-30", completions }).completedAt).toBe(
      null,
    );
  });

  it("drops dates without an occurrence and cancelled ones", () => {
    const completions = { "2026-03-17": at, "2026-03-23": at, "2026-03-30": at };
    const exceptions = { "2026-03-23": { cancelled: true as const } };
    expect(settle({ completions, exceptions }).completions).toEqual({ "2026-03-30": at });
  });
});

describe("what is completed after a change of an event", () => {
  const at = "2026-03-16T10:00:00.000Z";
  const settle = (given: Partial<Parameters<typeof settledCompletions>[0]>) =>
    settledCompletions({
      recurrenceRule: "FREQ=WEEKLY",
      start: "2026-03-16",
      exceptions: {},
      completedAt: null,
      completions: {},
      ...given,
    });

  it("gives the completion of a single event to the first occurrence", () => {
    expect(settle({ completedAt: at })).toEqual({
      completedAt: null,
      completions: { "2026-03-16": at },
    });
  });

  it("gives the event the completion on the start date, and no other", () => {
    const completions = { "2026-03-16": at, "2026-03-23": at };
    expect(settle({ recurrenceRule: null, completions })).toEqual({
      completedAt: at,
      completions: {},
    });
    const moved = settle({ recurrenceRule: null, start: "2026-03-30", completions });
    expect(moved.completedAt).toBeNull();
  });

  it("drops dates without an occurrence and cancelled ones", () => {
    const completions = { "2026-03-17": at, "2026-03-23": at, "2026-03-30": at };
    const exceptions = { "2026-03-23": { cancelled: true as const } };
    expect(settle({ completions, exceptions }).completions).toEqual({ "2026-03-30": at });
  });
});
