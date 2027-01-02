// @vitest-environment jsdom
// A dialog of a task and one of an event take turns.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { TasksProvider, useTasks } from "@/features/tasks/tasks-provider";
import { renderWithMessages } from "@/test/render";

import { loadCalendar, sendChange as sendEvent } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn(), sendChange: vi.fn() }));
const taskApi = vi.hoisted(() => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("@/features/tasks/api", () => taskApi);
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

const now = Date.parse("2026-12-31T13:00:00Z");
const snapshot = {
  readAt: now,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events: [],
  tasks: [],
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
/**
 * A history as in a browser: a step back arrives later, also if an entry was
 * added in between. jsdom drops the step then.
 */
function browserHistory() {
  const entries: unknown[] = [null];
  let index = 0;
  vi.spyOn(window.history, "state", "get").mockImplementation(() => entries[index]);
  vi.spyOn(window.history, "pushState").mockImplementation((state) => {
    entries.splice(++index, entries.length, state);
  });
  vi.spyOn(window.history, "back").mockImplementation(() => {
    setTimeout(() => {
      index = Math.max(0, index - 1);
      window.dispatchEvent(new PopStateEvent("popstate", { state: entries[index] }));
    }, 5);
  });
}

beforeEach(() => {
  browserHistory();
  vi.mocked(loadCalendar).mockResolvedValue({ status: "signed_out" });
  taskApi.loadSnapshot.mockResolvedValue({ status: "signed_out" });
});
afterEach(async () => {
  cleanup();
  await settled();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

let tasks: ReturnType<typeof useTasks>;
function Probe() {
  const current = useTasks();
  useEffect(() => {
    tasks = current;
  });
  return null;
}

/** Lets answers and steps back in the history arrive. */
const settled = () => act(() => new Promise<void>((done) => setTimeout(done, 40)));
const dialog = () => screen.getByRole("dialog");
const heading = () => within(dialog()).getByRole("heading", { level: 2 }).textContent;
const title = () => within(dialog()).getByLabelText<HTMLInputElement>("Titel");
const click = (name: string) => fireEvent.click(within(dialog()).getByRole("button", { name }));
const asking = () => within(dialog()).queryByRole("button", { name: "Verwerfen" });
async function back() {
  act(() => window.history.back());
  await settled();
}

function show() {
  renderWithMessages(
    <ChangesProvider>
      <TasksProvider>
        <CalendarProvider>
          <Probe />
          <CalendarView
            snapshot={snapshot}
            address={{ view: "week", date: "2026-12-31" }}
            followsToday={false}
            now={now}
          />
        </CalendarProvider>
      </TasksProvider>
    </ChangesProvider>,
  );
}

const openEvent = () => fireEvent.click(screen.getByRole("button", { name: "Neuer Eintrag" }));
/** Only an entry of several days is saved as an event. */
const openSavedEvent = async () => {
  openEvent();
  fireEvent.change(within(dialog()).getByLabelText("Letzter Tag"), {
    target: { value: "2027-01-02" },
  });
};
const openTask = () => act(() => tasks.openNew());

/** Saves what the dialog in front has and closes it, without an answer yet. */
async function saveAndClose(name: string) {
  fireEvent.change(title(), { target: { value: name } });
  click("Speichern");
  click("Schließen");
  await settled();
}

/** An answer that is given when the test says so. */
function held(send: typeof sendEvent | typeof taskApi.sendChange) {
  let answer!: () => void;
  vi.mocked(send as typeof sendEvent).mockReturnValue(
    new Promise((done) => (answer = () => done({ outcome: { status: "offline" } }))),
  );
  return async () => {
    answer();
    await settled();
  };
}

it.each([
  ["an event after a task", sendEvent, openSavedEvent, openTask, "Neuer Eintrag"],
  ["a task after an event", taskApi.sendChange, openTask, openEvent, "Neue Aufgabe"],
] as const)("shows %s without taking a step back for a press of back", async (...args) => {
  const [, send, openFailing, openOther, expected] = args;
  show();
  const answer = held(send);
  await openFailing();
  await saveAndClose("Wartet");
  await openOther();
  await settled();
  // It failed, so it comes back behind the open one.
  await answer();
  expect(heading()).not.toBe(expected);

  click("Schließen");
  await settled();
  expect(heading()).toBe(expected);
  expect(title().value).toBe("Wartet");
  expect(asking()).toBeNull();

  // It has an entry of its own: back asks, and again goes back to the form.
  await back();
  expect(asking()).not.toBeNull();
  await back();
  expect(asking()).toBeNull();
  expect(title().value).toBe("Wartet");
});
