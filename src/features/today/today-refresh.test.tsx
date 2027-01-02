// @vitest-environment jsdom
// How often the Today view reads the calendar, down to `fetch`.
import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { CalendarProvider } from "@/features/calendar/calendar-provider";
import type { CalendarSnapshot } from "@/features/calendar/types";
import { FocusProvider } from "@/features/focus/focus-provider";
import type { FocusSnapshot } from "@/features/focus/state";
import { PlanningProvider } from "@/features/planning/planning-provider";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import type { Snapshot } from "@/features/tasks/types";
import { renderWithMessages } from "@/test/render";

import { TodayView } from "./today-view";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));

const now = Date.parse("2027-05-03T10:00:00Z");
const day = "2027-05-03";
const tasks: Snapshot = {
  readAt: now,
  meta: { projects: [], tags: [], inboxOpen: 0, timeZone: "Europe/Berlin" },
  lists: { today: { open: [], completed: [], completedTotal: 0 } },
};
const calendar: CalendarSnapshot = {
  readAt: now,
  from: day,
  to: day,
  timeZone: "Europe/Berlin",
  series: {},
  events: [],
  tasks: [],
  blocks: [],
};
const focus: FocusSnapshot = {
  state: {
    now: new Date(now).toISOString(),
    session: null,
    rounds: 0,
    suggested: "focus",
    lengths: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 },
    lastTask: null,
  },
  day: [],
  timeZone: "Europe/Berlin",
};
const fetched = vi.fn();
const reads = () => fetched.mock.calls.filter(([url]) => String(url).startsWith("/api/calendar?"));

beforeEach(() => {
  vi.useFakeTimers({ now });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.stubGlobal("fetch", fetched);
  fetched.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/focus")) return new Response(null, { status: 500 });
    const body = url.startsWith("/api/calendar?") ? calendar : tasks;
    return new Response(JSON.stringify(body));
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time));

describe("the Today view", () => {
  it("reads the calendar on arriving and then once a minute, and no more", async () => {
    renderWithMessages(
      <ChangesProvider>
        <TasksProvider>
          <CalendarProvider>
            <PlanningProvider>
              <FocusProvider>
                <TodayView
                  tasks={tasks}
                  calendar={calendar}
                  focus={focus}
                  now={now}
                />
              </FocusProvider>
            </PlanningProvider>
          </CalendarProvider>
        </TasksProvider>
      </ChangesProvider>,
    );
    // Past the reading in advance, which the Today view has none of.
    await pass(59_000);
    expect(reads()).toHaveLength(1);
    await pass(2_000);
    expect(reads()).toHaveLength(2);
    await pass(60_000);
    expect(reads()).toHaveLength(3);
  });
});
