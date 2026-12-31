import { describe, expect, it } from "vitest";

import { createEventSchema, listEventsSchema, updateEventSchema } from "./event-input";

const timed = { title: "Dentist", start: "2026-03-29T09:00", end: "2026-03-29T10:00" };
const allDay = { title: "Holiday", startDate: "2026-07-01", endDate: "2026-07-14" };

/** The fields that an input is refused for. */
function refused(schema: typeof createEventSchema | typeof updateEventSchema, input: object) {
  const result = schema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
}

describe("event input", () => {
  it("takes both forms", () => {
    expect(createEventSchema.parse(timed)).toEqual({ ...timed, notes: "" });
    expect(createEventSchema.parse(allDay)).toEqual({ ...allDay, notes: "" });
    expect(createEventSchema.parse({ ...timed, timeZone: "america/new_york" }).timeZone).toBe(
      "America/New_York",
    );
  });

  it.each([
    ["start", { start: "2026-03-29T09:00Z" }],
    ["start", { start: "2026-03-29T09:00:00" }],
    ["start", { start: "2026-02-30T09:00" }],
    ["start", { start: "1899-12-31T09:00" }],
    ["end", { end: "3000-01-01T09:00" }],
    ["end", { end: undefined }],
    ["timeZone", { timeZone: "+01:00" }],
    ["title", { title: "  " }],
    ["notes", { notes: "x".repeat(20_001) }],
  ])("refuses a wrong %s", (field, change) => {
    expect(refused(createEventSchema, { ...timed, ...change })).toEqual([field]);
  });

  it("refuses a mix of the forms", () => {
    expect(refused(createEventSchema, { ...allDay, start: timed.start })).toEqual(["start"]);
    expect(refused(updateEventSchema, { startDate: "2026-07-01", timeZone: "UTC" })).toEqual([
      "timeZone",
    ]);
    expect(refused(createEventSchema, { title: "Nothing" })).toEqual(["start", "end"]);
  });

  it("reads at most 100 days at once", () => {
    const range = (to: string) => listEventsSchema.safeParse({ from: "2026-01-01", to }).success;
    expect([range("2026-01-01"), range("2026-04-10"), range("2026-04-11")]).toEqual([
      true,
      true,
      false,
    ]);
    expect(range("2025-12-31")).toBe(false);
  });
});
