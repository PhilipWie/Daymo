import { describe, expect, it } from "vitest";

import { maxExceptionText } from "./series";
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
