// @vitest-environment jsdom
// The minute read of the task lists, down to `fetch`.
import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { sessionResumed } from "@/lib/request";
import { renderWithMessages } from "@/test/render";

import { TaskShell } from "./task-shell";
import { TasksProvider, useTaskState } from "./tasks-provider";
import type { Snapshot } from "./types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const now = Date.parse("2026-12-31T13:00:00Z");
const snapshot: Snapshot = {
  readAt: now,
  lists: {},
  meta: { projects: [], tags: [], inboxOpen: 0, timeZone: "Europe/Berlin" },
};
const fetched = vi.fn();
const answer = (status = 200) =>
  fetched.mockImplementation(async () => new Response(JSON.stringify(snapshot), { status }));
let visibility: DocumentVisibilityState;

beforeEach(() => {
  vi.useFakeTimers({ now });
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.stubGlobal("fetch", fetched);
  answer();
});
afterEach(() => {
  cleanup();
  sessionResumed();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  document.body.innerHTML = "";
});

const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time));
const become = (state: DocumentVisibilityState) =>
  act(async () => {
    visibility = state;
    document.dispatchEvent(new Event("visibilitychange"));
  });

function Page() {
  useTaskState(snapshot, "inbox");
  return null;
}
const show = () =>
  renderWithMessages(
    <ChangesProvider>
      <TasksProvider>
        <TaskShell snapshot={snapshot}>
          <Page />
        </TaskShell>
      </TasksProvider>
    </ChangesProvider>,
  );

describe("the task lists", () => {
  it("are read once a minute, also with the shell and a page that both show them", async () => {
    show();
    await pass(61_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    await pass(60_000);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("are not tried again while the window is hidden, also after a failed read", async () => {
    fetched.mockRejectedValue(new TypeError("offline"));
    show();
    await pass(61_000);
    await become("hidden");
    await pass(10 * 60_000);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("are left alone after the session has ended, until the window comes back", async () => {
    answer(401);
    show();
    await pass(5 * 60_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    answer();
    await become("hidden");
    await become("visible");
    await pass(61_000);
    expect(fetched.mock.calls.length).toBeGreaterThan(1);
  });

  it("are not taken while something is dragged", async () => {
    show();
    document.body.setAttribute("data-dragging", "");
    await pass(3 * 60_000);
    expect(fetched).not.toHaveBeenCalled();
    document.body.removeAttribute("data-dragging");
    await pass(1_000);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
