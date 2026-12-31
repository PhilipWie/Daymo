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
  ask: () => ({}),
  take: vi.fn(() => true),
  reload: vi.fn(async () => {}),
  record: vi.fn(),
  report: vi.fn(),
  withdraw: vi.fn(),
  inform: vi.fn(),
  undone: vi.fn(),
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

  it("sends one request per change at a time, which counts as unsaved", async () => {
    let answer!: (value: { outcome: Outcome }) => void;
    vi.mocked(sendUndo).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useUndo(host), { wrapper });

    await act(async () => result.current.undo("change", "A"));
    await act(async () => result.current.undo("change", "A"));
    expect(sendUndo).toHaveBeenCalledTimes(1);
    expect(result.current.unsaved).toBe(true);
    await act(async () => answer({ outcome: done("made") }));
    expect(result.current.unsaved).toBe(false);
  });

  it("notes the new versions, so that the next change is no conflict", async () => {
    const undo = await setup();
    await undo({ status: "ok", changeId: "made", versions: [{ id: "task", from: 1, to: 2 }] });
    expect(host.record).toHaveBeenCalledWith("task", 1, 2);
  });

  it.each<[Outcome, string[][]]>([
    [{ status: "ok", changeId: "made", versions: [{ id: "task", from: 1, to: 2 }] }, [["task"]]],
    [{ status: "already" }, [[]]],
    [{ status: "timeout" }, [[]]],
    [{ status: "refused", reason: "Grund." }, []],
  ])("tells what may have been taken back (%#)", async (answer, told) => {
    const undo = await setup();
    await undo(answer);
    expect(host.undone.mock.calls.map(([ids]) => ids)).toEqual(told);
  });

  it("reads the lists again if it does not know what happened", async () => {
    const undo = await setup();
    await undo({ status: "timeout" });
    expect(host.reload).toHaveBeenCalled();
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
