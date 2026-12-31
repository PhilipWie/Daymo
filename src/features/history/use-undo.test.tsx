// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";

import { sendUndo, type Outcome } from "./api";
import { useUndo } from "./use-undo";

const page = vi.hoisted(() => ({ path: "/tasks" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));
vi.mock("./api", () => ({ sendUndo: vi.fn() }));

const done = (changeId: string | null): Outcome => ({ status: "ok", changeId, versions: [] });

let key = 0;
const host = {
  lists: () => [],
  receive: vi.fn(),
  reload: vi.fn(async () => {}),
  record: vi.fn(),
  report: vi.fn(),
  withdraw: vi.fn(),
  inform: vi.fn(),
  stamp: () => ++key,
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <NextIntlClientProvider locale="de" messages={de}>
    {children}
  </NextIntlClientProvider>
);

async function setup() {
  const { result } = renderHook(() => useUndo(host), { wrapper });
  return async (answer: Outcome, redo?: boolean) => {
    vi.mocked(sendUndo).mockResolvedValueOnce({ outcome: answer });
    await act(async () => result.current.undo("change", "A", redo));
  };
}

beforeEach(() => vi.clearAllMocks());

describe("useUndo", () => {
  it.each([
    [done("made"), false, "Rückgängig gemacht: „A“."],
    [done("made"), true, "Wiederholt: „A“."],
    [done(null), false, "„A“: Es gab nichts mehr rückgängig zu machen."],
    [done(null), true, "„A“: Es gab nichts mehr zu wiederholen."],
    [{ status: "already" } as const, true, "„A“ war schon wiederholt."],
  ])("says what happened (%#)", async (answer, redo, message) => {
    const undo = await setup();
    await undo(answer, redo);
    expect(host.inform).toHaveBeenCalledWith(message);
  });

  it("says that a redo did not work", async () => {
    const undo = await setup();
    await undo({ status: "refused", reason: "Grund." }, true);
    expect(host.report.mock.calls[0]![0]).toBe("„A“ wurde nicht wiederholt. Grund.");
  });

  it("withdraws the errors of earlier attempts once it has worked", async () => {
    const undo = await setup();
    await undo({ status: "offline" });
    const [, about] = host.report.mock.calls[0]!;
    expect(host.withdraw).not.toHaveBeenCalled();
    await undo(done("made"));
    expect(host.withdraw).toHaveBeenCalledWith(about);
  });
});
