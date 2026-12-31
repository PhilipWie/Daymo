import { describe, expect, it } from "vitest";

import { agendaDays } from "./agenda";
import { allDay, dueTask, timed } from "./test-events";

describe("agendaDays", () => {
  it("says the times, with dates for what goes over the day", () => {
    const events = [
      timed("point", "2027-03-01T08:00", "2027-03-01T08:00"),
      timed("hour", "2027-03-01T09:00", "2027-03-01T10:00"),
      timed("night", "2027-03-01T23:00", "2027-03-02T01:00"),
      allDay("day", "2027-03-01"),
    ];
    const tasks = [dueTask("any", "2027-03-01"), dueTask("set", "2027-03-01", "17:30:00")];
    const [day] = agendaDays(events, tasks, ["2027-03-01"], {
      locale: "en",
      timeZone: "Europe/Berlin",
    });
    expect(day!.items.map((item) => item.time)).toEqual([
      null,
      "08:00",
      "09:00 – 10:00",
      "1 Mar 2027, 23:00 – 2 Mar 2027, 01:00",
      null,
      "17:30",
    ]);
  });
});
