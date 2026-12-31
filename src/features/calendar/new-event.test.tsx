// @vitest-environment jsdom
// How the calendar opens the dialog of events, from the page to the server's answer.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { sendUndo } from "@/components/changes/api";
import { ChangesProvider, useDialogTurn } from "@/components/changes/changes-provider";
import { renderWithMessages } from "@/test/render";

import { loadCalendar, sendChange, type EventRequest } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import { timed } from "./test-events";
import type { CalendarSnapshot, CalendarView as View, EventView } from "./types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn(), sendChange: vi.fn() }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));
vi.mock("@/features/tasks/tasks-provider", () => ({ useTasks: () => ({ watch: () => () => {} }) }));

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
  await answered();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const snapshot = (events: EventView[] = [], readAt = now): CalendarSnapshot => ({
  readAt,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  events,
  tasks: [],
});

function show(view: View | null, events: EventView[] = [], date = "2026-12-31") {
  return renderWithMessages(
    <ChangesProvider>
      <CalendarProvider>
        <CalendarView
          snapshot={snapshot(events)}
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
const newButton = () => screen.getByRole("button", { name: "Neuer Termin" });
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
