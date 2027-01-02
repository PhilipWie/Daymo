import { describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";
import en from "@/messages/en.json";
import { listHistory } from "@/server/services/history";

import { readHistorySnapshot, undoView } from "./snapshot";
import { maxPages } from "./types";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "de",
  getTranslations: async () => (key: string, values?: { name?: string }) =>
    values?.name ? `${key} ${values.name}` : key,
}));
vi.mock("@/server/services/user-settings", () => ({
  getUserTimeZone: async () => "Europe/Berlin",
}));
vi.mock("@/server/services/history", () => ({ listHistory: vi.fn() }));

const page = (nextBefore: number | null) => {
  vi.mocked(listHistory).mockResolvedValue({ status: "ok", value: { entries: [], nextBefore } });
};
const session = {} as never;

describe("readHistorySnapshot", () => {
  it("offers older changes, up to the last page that can be asked for", async () => {
    page(5);
    expect(await readHistorySnapshot(session, 1)).toMatchObject({ hasMore: true, cutOff: false });
    expect(await readHistorySnapshot(session, maxPages)).toMatchObject({
      hasMore: false,
      cutOff: true,
    });
  });

  it("says that a change came from an agent, with the name of its token", async () => {
    const entry = (changeId: string, tokenName: string | null) => ({
      changeId,
      createdAt: new Date("2027-03-28T10:00:00Z"),
      actor: "mcp",
      tokenName,
      items: [{ kind: "task", id: "a", title: "A", action: "update", fields: [] }],
      totalItems: 1,
      undo: { possible: true },
    });
    vi.mocked(listHistory).mockResolvedValue({
      status: "ok",
      value: {
        entries: [entry("a", "Helper"), entry("b", null)] as never,
        nextBefore: null,
      },
    });

    const { entries } = await readHistorySnapshot(session, 1);

    expect(entries.map((found) => found.actor)).toEqual(["actor.agentNamed Helper", "actor.mcp"]);
    for (const messages of [de, en]) {
      expect(messages.History.actor.agentNamed).toContain("{name}");
    }
  });

  it("says the day of each change as the user has it, also around a clock change", async () => {
    const item = { kind: "task", id: "a", title: "A", action: "update", fields: [] };
    const entry = (createdAt: string) => ({
      changeId: createdAt,
      createdAt: new Date(createdAt),
      actor: "mcp",
      tokenName: null,
      items: [item],
      totalItems: 1,
      undo: { possible: true },
    });
    vi.mocked(listHistory).mockResolvedValue({
      status: "ok",
      value: {
        entries: [
          "2027-03-28T22:10:00Z",
          "2027-03-27T23:10:00Z",
          "2027-03-27T22:10:00Z",
        ].map(entry) as never,
        nextBefore: null,
      },
    });

    const { entries, timeZone } = await readHistorySnapshot(session, 1);

    expect(entries.map(({ day, dayLabel, timeLabel }) => [day, dayLabel, timeLabel])).toEqual([
      ["2027-03-29", "Montag, 29. März 2027", "00:10"],
      ["2027-03-28", "Sonntag, 28. März 2027", "00:10"],
      ["2027-03-27", "Samstag, 27. März 2027", "23:10"],
    ]);
    expect(entries[0]).toMatchObject({ actorKind: "mcp" });
    expect(timeZone).toBe("Europe/Berlin");
  });

  it("is complete at the end of the history", async () => {
    page(null);
    expect(await readHistorySnapshot(session, 1)).toMatchObject({ hasMore: false, cutOff: false });
  });
});

describe("events in the history", () => {
  type Change = { field: string; before?: unknown; after?: unknown };

  async function shown(action: string, fields: Change[], timeZones?: string[]) {
    vi.mocked(listHistory).mockResolvedValue({
      status: "ok",
      value: {
        entries: [
          {
            changeId: "c",
            createdAt: new Date("2026-03-01T12:00:00Z"),
            actor: "ui",
            tokenName: null,
            items: [{ kind: "event", id: "a", title: "A", action, fields, timeZones }],
            totalItems: 1,
            undo: { possible: true },
          },
        ] as never,
        nextBefore: null,
      },
    });
    const { entries } = await readHistorySnapshot(session, 1);
    return entries[0]!.items[0]!.fields;
  }

  it("says times in the zone of the user and dates as they are, in order", async () => {
    const fields = await shown("update", [
      { field: "notes", before: "", after: "Room 2" },
      { field: "timezone", before: "Europe/Berlin", after: null },
      // The clocks go forward between these two.
      { field: "endsAt", before: "2026-03-29T01:30:00.000Z", after: null },
      { field: "startsAt", before: "2026-03-29T00:30:00.000Z", after: null },
      { field: "endDate", before: null, after: "2026-03-30" },
      { field: "startDate", before: null, after: "2026-03-29" },
      { field: "allDay", before: false, after: true },
    ]);

    expect(fields.map(({ label, before, after }) => [label, before, after])).toEqual([
      ["field.allDay", "value.no", "value.yes"],
      ["field.startDate", "value.none", "29.03.2026"],
      ["field.startsAt", "29.03.2026, 01:30", "value.none"],
      ["field.endDate", "value.none", "30.03.2026"],
      ["field.endsAt", "29.03.2026, 03:30", "value.none"],
      ["field.timezone", "Europe/Berlin", "value.none"],
      ["field.notes", "value.none", "Room 2"],
    ]);
  });

  it("says whose time it is if the event has another zone", async () => {
    const change = { field: "startsAt", before: "2026-06-01T07:00:00.000Z", after: null };
    const labels = async (zone: string) =>
      (await shown("update", [change], [zone, zone])).map((field) => field.label);

    expect(await labels("Europe/Berlin")).toEqual(["field.startsAt"]);
    expect(await labels("Asia/Tokyo")).toEqual(["field.startsAtYours"]);
  });

  it("leaves out the own zone of a new or deleted event only", async () => {
    const labels = async (action: string, change: Change) =>
      (await shown(action, [change])).map((field) => field.label);
    const zone = (name: string) => ({ field: "timezone", after: name });

    expect(await labels("create", zone("Europe/Berlin"))).toEqual([]);
    expect(await labels("delete", { field: "timezone", before: "Europe/Berlin" })).toEqual([]);
    expect(await labels("create", zone("Asia/Tokyo"))).toEqual(["field.timezone"]);
    expect(await labels("update", zone("Europe/Berlin"))).toEqual(["field.timezone"]);
  });

  it("says whether an event is completed, and for a series on which dates", async () => {
    const at = "2026-03-16T10:00:00.000Z";
    const fields = await shown("update", [
      { field: "completions", before: { "2026-03-16": at }, after: {} },
      { field: "completedAt", before: null, after: at },
    ]);

    expect(fields).toEqual([
      { label: "field.status", before: "value.open", after: "value.completed" },
      { label: "field.completions", after: "value.completion" },
    ]);
    for (const messages of [de, en]) {
      expect(messages.History.value.completion).toContain("{date}");
    }
  });

  it("names the one occurrence in the headline, also when cancelling drops its tick", async () => {
    const ticked = { "2026-03-16": "2026-03-16T10:00:00.000Z" };
    const completions = { field: "completions", before: ticked, after: {} };
    const exceptions = (date: string) => ({
      field: "exceptions",
      before: {},
      after: { [date]: { cancelled: true } },
    });
    const headline = async (...fields: Change[]) => {
      await shown("update", fields);
      const { entries } = await readHistorySnapshot(session, 1);
      return entries[0]!.text;
    };

    expect(await headline(exceptions("2026-03-16"), completions)).toBe("didOccurrence");
    expect(await headline(completions)).toBe("didOccurrence");
    expect(await headline(exceptions("2026-03-23"), completions)).toBe("did");
  });

  it("says the lines of a conflict in the same words", async () => {
    const view = await undoView(session, {
      status: "conflict",
      total: 1,
      conflicts: [
        {
          kind: "event",
          id: "a",
          title: "A",
          fields: [
            { field: "allDay", written: false, current: true },
            { field: "startsAt", written: "2026-03-12T08:00:00.000Z", current: null },
          ],
        },
      ],
    });

    expect(view).toMatchObject({
      items: [
        {
          fields: [
            { label: "field.allDay", written: "value.no", current: "value.yes" },
            { label: "field.startsAt", written: "12.03.2026, 09:00", current: "value.none" },
          ],
        },
      ],
    });
  });
});

describe("occurrences in the history", () => {
  async function shown(before: object, after: object) {
    vi.mocked(listHistory).mockResolvedValue({
      status: "ok",
      value: {
        entries: [
          {
            changeId: "c",
            createdAt: new Date("2026-03-01T12:00:00Z"),
            actor: "ui",
            tokenName: null,
            items: [
              {
                kind: "event",
                id: "a",
                title: "A",
                action: "update",
                fields: [{ field: "exceptions", before, after }],
              },
            ],
            totalItems: 1,
            undo: { possible: true },
          },
        ] as never,
        nextBefore: null,
      },
    });
    const { entries } = await readHistorySnapshot(session, 1);
    return { text: entries[0]!.text, field: entries[0]!.items[0]!.fields[0]! };
  }

  it("names the one date in the entry", async () => {
    const { text, field } = await shown({}, { "2026-03-05": { cancelled: true } });
    expect(text).toContain("didOccurrence");
    expect(field.before).toBeUndefined();
    expect(field.after).toContain("value.occurrence");
  });

  it("names a few dates and counts the rest", async () => {
    const dates = [1, 2, 3, 4, 5, 6, 7].map((day) => [`2026-03-0${day}`, { title: "x" }]);
    const { text, field } = await shown(Object.fromEntries(dates), {});
    expect(text).not.toContain("didOccurrence");
    const lines = field.after!.split("\n");
    expect(lines).toHaveLength(6);
    expect(lines[5]).toContain("value.moreDates");
  });
});

describe("time blocks in the history", () => {
  it("names them after their task and says their times in order", async () => {
    vi.mocked(listHistory).mockResolvedValue({
      status: "ok",
      value: {
        entries: [
          {
            changeId: "c",
            createdAt: new Date("2026-03-01T12:00:00Z"),
            actor: "ui",
            tokenName: null,
            items: [
              {
                kind: "time_block",
                id: "a",
                title: "Write",
                action: "update",
                // As the database orders the keys.
                fields: [
                  { field: "endsAt", before: "2026-03-05T09:00:00Z", after: "2026-03-05T10:00:00Z" },
                  { field: "startsAt", before: "2026-03-05T08:00:00Z", after: "2026-03-05T09:00:00Z" },
                ],
              },
            ],
            totalItems: 1,
            undo: { possible: false, reason: "block_removed" },
          },
        ] as never,
        nextBefore: null,
      },
    });
    const [entry] = (await readHistorySnapshot(session, 1)).entries;
    expect(entry!.items[0]!.fields.map((field) => field.label)).toEqual([
      "field.startsAt",
      "field.endsAt",
    ]);
    expect(entry!.items[0]!.fields[0]!.after).toContain("10:00");
    expect(entry!.undo).toEqual({ state: "never", reason: "refused.block_removed" });
  });
});

describe("focus sessions in the history", () => {
  it("says what happened, with or without a task, and the fields in order", async () => {
    const item = (action: string, status: string, title: string | null) => ({
      kind: "focus_session",
      id: "a",
      title,
      action,
      session: { kind: "focus", status },
      fields: [
        { field: "endedAt", before: null, after: "2026-03-05T09:00:00Z" },
        { field: "status", before: "running", after: status },
      ],
    });
    const change = (changeId: string, found: object) => ({
      changeId,
      createdAt: new Date("2026-03-01T12:00:00Z"),
      actor: "system",
      tokenName: null,
      items: [found],
      totalItems: 1,
      undo: { possible: false, reason: "session_not_undoable" },
    });
    vi.mocked(listHistory).mockResolvedValue({
      status: "ok",
      value: {
        entries: [
          change("a", item("complete", "completed", "Write")),
          change("b", item("update", "paused", null)),
          change("c", { ...item("update", "running", null), fields: [] }),
        ] as never,
        nextBefore: null,
      },
    });
    const [first, second, third] = (await readHistorySnapshot(session, 1)).entries;
    expect(third!.text).toContain("didSession");
    expect(first!.text).toContain("didSession");
    expect(first!.items[0]!.fields.map((field) => field.label)).toEqual([
      "field.status",
      "field.endedAt",
    ]);
    expect(first!.items[0]!.fields[0]!.after).toBe("value.sessionStatus.completed");
    expect(second!.title).toContain("kindName");
    expect(second!.undo).toEqual({ state: "never", reason: "" });
  });
});
