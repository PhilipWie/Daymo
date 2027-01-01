// @vitest-environment jsdom
// How the calendar opens the dialog of events, from the page to the server's answer.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DOUBLE_CLICK } from "@/components/ui/double-click";
import { sendUndo } from "@/components/changes/api";
import { ChangesProvider, useDialogTurn } from "@/components/changes/changes-provider";
import { renderWithMessages } from "@/test/render";

import { loadCalendar, sendChange, type Answer, type EventRequest } from "./api";
import { loadRange } from "./address";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { allDay, timed } from "./test-events";
import type { CalendarSnapshot, CalendarView as View, EventView } from "./types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn(), sendChange: vi.fn() }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));
vi.mock("@/features/tasks/tasks-provider", () => ({ useTasks: () => ({ pending: [], watch: () => () => {}, loadMeta: async () => {} }) }));

// Thursday, 31 December 2026, 14:00 in Berlin.
const now = Date.parse("2026-12-31T13:00:00Z");
const early = timed("Früh", "2026-12-31T09:00", "2026-12-31T10:00");

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  // Only the clock: a closing dialog steps back in the history, which takes timers.
  vi.useFakeTimers({ now, toFake: ["Date"] });
  vi.mocked(loadCalendar).mockResolvedValue({ status: "signed_out" });
});
afterEach(async () => {
  cleanup();
  // Before waiting, which takes real timers.
  vi.useRealTimers();
  await answered();
  vi.resetAllMocks();
});

const snapshot = (events: EventView[] = [], readAt = now): CalendarSnapshot => ({
  readAt,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events,
  tasks: [],
});

function show(view: View | null, events: EventView[] = [], date = "2026-12-31") {
  return renderWithMessages(
    <ChangesProvider>
      <CalendarProvider>
        <CalendarView
          // As the server renders it, with the days of the view.
          snapshot={{ ...snapshot(events), ...loadRange({ view, date }) }}
          address={{ view, date }}
          followsToday={false}
          now={now}
        />
      </CalendarProvider>
    </ChangesProvider>,
  );
}

const today = "Donnerstag, 31. Dezember, Heute";
const region = (name = today) => screen.getByRole("region", { name });
const newButton = () => screen.getByRole("button", { name: "Neuer Eintrag" });
const dialog = () => screen.getByRole("dialog");
const value = (name: string) => dialog().querySelector<HTMLInputElement>(`[name="${name}"]`)?.value;
/** Start and end as the dialog shows them. */
const times = () => ["startDate", "startTime", "endDate", "endTime"].map(value);
const type = (label: string, text: string) =>
  fireEvent.change(within(dialog()).getByLabelText(label), { target: { value: text } });
/** Lets the answers of the server arrive. */
const answered = () => act(() => new Promise<void>((done) => setTimeout(done, 20)));
async function press(name: string) {
  fireEvent.click(within(dialog()).getByRole("button", { name }));
  await answered();
}
/** As a click of a button does in a browser, which jsdom leaves out. */
function activate(element: HTMLElement) {
  act(() => element.focus());
  fireEvent.click(element);
}

type Point = { x?: number; y?: number; button?: number };
function pointer(target: Element, type: string, { x = 0, y = 0, button = 0 }: Point) {
  const init = { bubbles: true, clientX: x, clientY: y, button };
  fireEvent(target, new MouseEvent(type, init));
}
/** A press and a release, as far apart as `from` and `to`. */
function click(target: Element, to: Point = {}, from: Point = to) {
  pointer(target, "pointerdown", from);
  pointer(target, "click", to);
}

/** The time axis of today, scrolled so that midnight is 500 px above the window. */
function axis() {
  const element = region().querySelector<HTMLElement>("[data-axis]")!;
  element.getBoundingClientRect = () => ({ top: -500, height: 24 * 52 }) as DOMRect;
  return element;
}
/** Where 10:45 is on it. */
const quarterToEleven = -500 + 10.75 * 52;

/** The server does what was sent, and keeps it. */
function server(start: EventView[] = []) {
  let events = start;
  vi.mocked(sendChange).mockImplementation(async (request: EventRequest) => {
    const id = request.type === "create" ? request.input.id : request.id;
    const before = events.find((event) => event.id === id);
    const item =
      request.type === "create"
        ? { ...timed(id, "2026-12-31T15:00", "2026-12-31T16:00"), title: request.input.title! }
        : request.type === "update"
          ? ({ ...before, ...{ title: request.input.title ?? before!.title }, version: 2 } as EventView)
          : before!;
    events = events.filter((event) => event.id !== id);
    if (request.type !== "trash") events = [...events, item];
    const outcome = { status: "ok" as const, item, changed: true, changeId: "c", versions: [] };
    return { outcome, snapshot: snapshot(events, now + vi.mocked(sendChange).mock.calls.length) };
  });
}

describe("the New event button", () => {
  it.each([
    ["day", "2026-12-31", ["2026-12-31", "15:00", "2026-12-31", "16:00"]],
    ["week", "2026-12-31", ["2026-12-31", "15:00", "2026-12-31", "16:00"]],
    ["month", "2026-12-31", ["2026-12-31", "15:00", "2026-12-31", "16:00"]],
    ["day", "2026-12-30", ["2026-12-30", "09:00", "2026-12-30", "10:00"]],
    ["week", "2027-01-02", ["2027-01-02", "09:00", "2027-01-02", "10:00"]],
    [null, "2027-01-02", ["2027-01-02", "09:00", "2027-01-02", "10:00"]],
    ["month", "2026-12-30", ["2026-12-30", undefined, "2026-12-30", undefined]],
  ] as const)("in the %s view of %s starts at the right time", (view, date, expected) => {
    show(view, [], date);
    activate(newButton());
    expect(times()).toEqual(expected);
  });

  it("gets the focus again after cancelling", async () => {
    show("week");
    activate(newButton());
    await press("Abbrechen");
    expect(document.activeElement).toBe(newButton());
  });
});

describe("a click on a free place", () => {
  it.each(["day", "week"] as const)("of the axis of a %s starts at its half hour", (view) => {
    show(view);
    click(axis(), { y: quarterToEleven });
    expect(times()).toEqual(["2026-12-31", "10:30", "2026-12-31", "11:30"]);
  });

  it("is none after a drag, after scrolling or with another button", () => {
    show("week");
    click(axis(), { y: quarterToEleven }, { y: quarterToEleven + 20 });
    click(axis(), { x: 30, y: quarterToEleven }, { x: 0, y: quarterToEleven });
    click(axis(), { y: quarterToEleven, button: 2 });
    pointer(axis(), "pointerdown", { y: quarterToEleven });
    screen.getByRole("group", { name: "Zeitplan" }).scrollTop = 100;
    pointer(axis(), "click", { y: quarterToEleven });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is none on an event, which opens instead", () => {
    show("week", [early]);
    click(within(region()).getByRole("button", { name: /Früh/ }), { y: quarterToEleven });
    expect(within(dialog()).getByRole("heading").textContent).toBe("Termin bearbeiten");
    expect(value("startTime")).toBe("09:00");
  });

  it.each(["day", "week"] as const)("above the axis of a %s is all day", (view) => {
    show(view);
    click(region().querySelector("[data-above]")!);
    expect(times()).toEqual(["2026-12-31", undefined, "2026-12-31", undefined]);
  });

  it("of a cell of the month is all day, but not on the number of the day", () => {
    show("month");
    const cell = document.querySelector('[aria-labelledby="month-2027-01-02"]')!;
    const link = cell.querySelector("a")!;
    link.addEventListener("click", (event) => event.preventDefault());
    click(link);
    expect(screen.queryByRole("dialog")).toBeNull();
    click(cell);
    expect(times()).toEqual(["2027-01-02", undefined, "2027-01-02", undefined]);
  });
});

describe("events in the calendar", () => {
  it.each(["day", "week", "month"] as const)("open their dialog from the %s", (view) => {
    show(view, [early]);
    fireEvent.click(screen.getAllByRole("button", { name: /Früh/ })[0]!);
    expect(within(dialog()).getByLabelText<HTMLInputElement>("Titel").value).toBe("Früh");
  });

  it("cannot be opened while the server has not answered for a new one", async () => {
    let answer!: () => void;
    vi.mocked(sendChange).mockReturnValue(
      new Promise((done) => (answer = () => done({ outcome: { status: "offline" } }))),
    );
    show("week");
    activate(newButton());
    type("Titel", "Planung");
    type("Letzter Tag", "2027-01-01");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Speichern" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Schließen" }));
    const event = within(region()).getByRole("button", { name: /Planung/ });
    expect(event.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(event);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Changes go out one after the other, also over the tests of this file.
    answer();
    await answered();
  });

  it("are created, changed and deleted, and the focus follows", async () => {
    server();
    show("week");
    const event = (name: RegExp) => within(region()).getByRole("button", { name });

    activate(newButton());
    type("Titel", "Planung");
    type("Letzter Tag", "2027-01-01");
    await press("Speichern");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(event(/Planung/).getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(event(/Planung/));

    activate(event(/Planung/));
    type("Titel", "Rückblick");
    await press("Speichern");
    expect(document.activeElement).toBe(event(/Rückblick/));

    activate(event(/Rückblick/));
    await press("In den Papierkorb");
    expect(within(region()).queryByRole("button", { name: /Rückblick/ })).toBeNull();
    expect(document.activeElement).toBe(newButton());
  });

  it("come back with Undo after deleting", async () => {
    server([early]);
    vi.mocked(sendUndo).mockResolvedValue({
      outcome: { status: "ok", changeId: "u", versions: [] },
    });
    show("week", [early]);
    activate(within(region()).getByRole("button", { name: /Früh/ }));
    await press("In den Papierkorb");
    expect(within(region()).queryByRole("button", { name: /Früh/ })).toBeNull();

    vi.mocked(loadCalendar).mockResolvedValue(snapshot([early], now + 10));
    fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));
    await answered();
    expect(vi.mocked(sendUndo).mock.calls[0]![0]).toMatchObject({ changeId: "c" });
    expect(within(region()).getByRole("button", { name: /Früh/ })).toBeTruthy();
  });
});

/** Answers that are given when the test says so, in the order of the requests. */
function heldServer() {
  const answers: ((answer: Answer) => void)[] = [];
  vi.mocked(sendChange).mockImplementation(
    () => new Promise<Answer>((done) => answers.push(done)),
  );
  return async (answer: Answer) => {
    answers.shift()!(answer);
    await answered();
  };
}
const sentInput = (call: number) =>
  (vi.mocked(sendChange).mock.calls[call]![0] as Extract<EventRequest, { type: "update" }>).input;
const ok = (item: EventView) => ({
  status: "ok" as const,
  item,
  changed: true,
  changeId: "c",
  versions: [],
});
const anyEntry = (name: RegExp) => screen.getAllByRole("button", { name })[0]!;

const meeting = timed("Treffen", "2026-12-31T10:00", "2026-12-31T11:00");
const trip = allDay("Reise", "2026-12-29", "2026-12-30");
const scenarios = [
  {
    name: "a timed event",
    title: /Treffen/,
    before: meeting,
    moved: { ...timed("Treffen", "2026-12-31T14:00", "2026-12-31T15:00"), version: 2 },
    move: ["Beginn", "14:00"],
    end: ["Ende", "16:00"],
    sent: { start: "2026-12-31T10:00", end: "2026-12-31T16:00" },
    sentAfterUndo: { start: "2026-12-31T14:00", end: "2026-12-31T16:00" },
  },
  {
    name: "an all-day event",
    title: /Reise/,
    before: trip,
    moved: { ...allDay("Reise", "2027-01-01", "2027-01-02"), version: 2 },
    move: ["Tag", "2027-01-01"],
    end: ["Letzter Tag", "2027-01-03"],
    sent: { startDate: "2026-12-29", endDate: "2027-01-03" },
    sentAfterUndo: { startDate: "2027-01-01", endDate: "2027-01-03" },
  },
] as const;

describe.each(scenarios)("a second change of $name", (scenario) => {
  const { title, before, moved } = scenario;
  const change = ([name, text]: readonly [string, string]) => type(name, text);

  it("waits for the answer, and after a failure sends both ends", async () => {
    const answer = heldServer();
    show("week", [before]);
    activate(anyEntry(title));
    change(scenario.move);
    await press("Speichern");
    await press("Schließen");
    expect(anyEntry(title).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(anyEntry(title));
    expect(screen.queryByRole("dialog")).toBeNull();

    await answer({ outcome: { status: "server_error" } });
    // The input comes back. Without it, the event is as it was.
    vi.setSystemTime(Date.now() + DOUBLE_CLICK + 1);
    await press("Schließen");
    expect(anyEntry(title).getAttribute("aria-disabled")).toBeNull();
    activate(anyEntry(title));
    change(scenario.end);
    await press("Speichern");
    expect(sentInput(1)).toMatchObject(scenario.sent);
    await answer({ outcome: { status: "offline" } });
  });

  it("sends both ends while an undo is on its way", async () => {
    const answer = heldServer();
    let undone!: () => void;
    vi.mocked(sendUndo).mockReturnValue(
      new Promise((done) => (undone = () => done({ outcome: { status: "offline" } }))),
    );
    show("week", [before]);
    activate(anyEntry(title));
    change(scenario.move);
    await press("Speichern");
    await answer({ outcome: ok(moved), snapshot: snapshot([moved], now + 1) });
    expect(anyEntry(title).getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));
    activate(anyEntry(title));
    change(scenario.end);
    await press("Speichern");
    // Changes and undos go out one after the other.
    undone();
    await answered();
    expect(sentInput(1)).toMatchObject(scenario.sentAfterUndo);
    await answer({ outcome: { status: "offline" } });
  });
});

describe("a late answer", () => {
  it("after the timeout frees the event, and then closes the dialog", async () => {
    vi.useFakeTimers({ now });
    const answers: ((answer: Answer) => void)[] = [];
    vi.mocked(sendChange).mockImplementation(
      () => new Promise<Answer>((done) => answers.push(done)),
    );
    const wait = (time: number) => act(() => vi.advanceTimersByTimeAsync(time));
    const disabled = () => document.querySelector("[data-event]")!.getAttribute("aria-disabled");
    show("week", [meeting]);
    activate(anyEntry(/Treffen/));
    type("Titel", "Später");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Speichern" }));
    await wait(0);
    expect(disabled()).toBe("true");
    await wait(10_000);
    expect(value("title")).toBe("Später");
    expect(disabled()).toBeNull();

    const saved = { ...meeting, title: "Später", version: 2 };
    answers[0]!({ outcome: ok(saved), snapshot: snapshot([saved], now + 20_000) });
    await wait(100);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(region()).getByRole("button", { name: /Später/ })).toBeTruthy();
  });
});

describe("after a reload", () => {
  it("with another zone, a click in the grid makes an event in that zone", async () => {
    server();
    vi.mocked(loadCalendar).mockResolvedValue({
      ...snapshot([], now + 10),
      timeZone: "America/New_York",
    });
    show("week");
    await answered();
    click(axis(), { y: quarterToEleven });
    type("Titel", "Anruf");
    type("Letzter Tag", "2027-01-01");
    await press("Speichern");
    expect(vi.mocked(sendChange).mock.calls[0]![0]).toMatchObject({
      input: { timeZone: "America/New_York" },
    });
  });
});

describe("an answer for a range that was left", () => {
  const old = snapshot([], now + 1);
  const conflict = { status: "conflict" as const, current: { ...meeting, title: "Anders" } };
  it.each([
    { outcome: ok(meeting), snapshot: old },
    { outcome: conflict, snapshot: old },
    { outcome: { status: "not_found" as const }, snapshot: old },
    { outcome: conflict },
  ])("reloads the range on screen after $outcome.status", async (reply) => {
    const answer = heldServer();
    const tree = (from: string, to: string, date: string) => (
      <ChangesProvider>
        <CalendarProvider>
          <CalendarView
            snapshot={{ ...snapshot([meeting]), from, to }}
            address={{ view: "week", date }}
            followsToday={false}
            now={now}
          />
        </CalendarProvider>
      </ChangesProvider>
    );
    const view = renderWithMessages(tree("2026-12-28", "2027-01-03", "2026-12-31"));
    activate(anyEntry(/Treffen/));
    type("Titel", "Verschoben");
    await press("Speichern");
    view.rerender(tree("2027-01-04", "2027-01-10", "2027-01-07"));
    await answered();
    vi.mocked(loadCalendar).mockClear();

    await answer(reply);
    expect(vi.mocked(loadCalendar).mock.calls[0]?.slice(0, 2)).toEqual([
      "2027-01-04",
      "2027-01-10",
    ]);
  });
});

describe("useDialogTurn", () => {
  function Part({ name, rank }: { name: string; rank?: number }) {
    return useDialogTurn(name, rank) ? <p>{name}</p> : null;
  }
  const tree = (tasks?: number, calendar?: number) => (
    <ChangesProvider>
      <Part name="tasks" rank={tasks} />
      <Part name="calendar" rank={calendar} />
    </ChangesProvider>
  );
  const shown = () => screen.queryAllByText(/^(tasks|calendar)$/).map((part) => part.textContent);

  it("lets only the dialog with the lowest rank of all parts show", () => {
    const view = renderWithMessages(tree(-1));
    expect(shown()).toEqual(["tasks"]);
    // A failed save brings the calendar's dialog back.
    view.rerender(tree(-1, 5));
    expect(shown()).toEqual(["tasks"]);
    view.rerender(tree(undefined, 5));
    expect(shown()).toEqual(["calendar"]);
  });
});
