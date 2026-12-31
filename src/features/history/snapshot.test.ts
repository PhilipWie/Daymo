import { afterEach, describe, expect, it, vi } from "vitest";

import { listHistory } from "@/server/services/history";

import { readHistorySnapshot } from "./snapshot";
import { maxPages } from "./types";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "de",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/server/services/user-settings", () => ({
  getUserTimeZone: async () => "Europe/Berlin",
}));
vi.mock("@/server/services/history", () => ({ listHistory: vi.fn() }));

const page = (nextBefore: number | null) => {
  vi.mocked(listHistory).mockResolvedValue({ status: "ok", value: { entries: [], nextBefore } });
};
const session = {} as never;

afterEach(() => {
  vi.useRealTimers();
});

describe("readHistorySnapshot", () => {
  it("offers older changes, up to the last page that can be asked for", async () => {
    page(5);
    expect(await readHistorySnapshot(session, 1)).toMatchObject({ hasMore: true, cutOff: false });
    expect(await readHistorySnapshot(session, maxPages)).toMatchObject({
      hasMore: false,
      cutOff: true,
    });
  });

  it("says the day of each change as the user has it, also around a clock change", async () => {
    // 00:30 in Berlin on the day after the clocks went forward.
    vi.useFakeTimers({ now: new Date("2027-03-28T22:30:00Z") });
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

    const { entries } = await readHistorySnapshot(session, 1);

    expect(entries.map(({ day, dayLabel, timeLabel }) => [day, dayLabel, timeLabel])).toEqual([
      ["2027-03-29", "today", "00:10"],
      ["2027-03-28", "yesterday", "00:10"],
      ["2027-03-27", "Samstag, 27. März 2027", "23:10"],
    ]);
    expect(entries[0]).toMatchObject({ actorKind: "mcp" });
  });

  it("is complete at the end of the history", async () => {
    page(null);
    expect(await readHistorySnapshot(session, 1)).toMatchObject({ hasMore: false, cutOff: false });
  });
});
