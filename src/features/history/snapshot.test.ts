import { describe, expect, it, vi } from "vitest";

import { listHistory } from "@/server/services/history";

import { readHistorySnapshot } from "./snapshot";
import { maxPages } from "./types";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "de",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/server/services/user-settings", () => ({ getUserTimeZone: async () => "UTC" }));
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

  it("is complete at the end of the history", async () => {
    page(null);
    expect(await readHistorySnapshot(session, 1)).toMatchObject({ hasMore: false, cutOff: false });
  });
});
