// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DOUBLE_CLICK } from "@/components/ui/double-click";
import { ChangesProvider } from "@/components/changes/changes-provider";
import { renderWithMessages } from "@/test/render";

import { loadCalendar, sendChange, type Outcome } from "./api";
import { CalendarProvider, useCalendarContext } from "./calendar-provider";
import { view } from "./state";
import { timed } from "./test-events";
import type { CalendarSnapshot, EventView } from "./types";

const page = vi.hoisted(() => ({ path: "/calendar" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));
vi.mock("./api", () => ({ sendChange: vi.fn(), loadCalendar: vi.fn() }));

// A new entry also asks for the projects, which these events have nothing to do with.
vi.mock("@/features/tasks/tasks-provider", () => ({
  useTasks: () => ({ pending: [], watch: () => () => {}, loadMeta: async () => {} }),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
/** Lets the time pass in which the X of a dialog still asks. */
function settle() {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + DOUBLE_CLICK + 1 });
}
beforeEach(() => {
  page.path = "/calendar";
  vi.mocked(loadCalendar).mockResolvedValue({ status: "offline" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  // Reading is tried again after a pause, which may end after the last test.
  vi.mocked(loadCalendar).mockResolvedValue({ status: "offline" });
});

const snapshot: CalendarSnapshot = {
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: {},
  events: [],
  tasks: [],
};
const demo = timed("Demo", "2026-12-31T10:00", "2026-12-31T11:00");

let calendar: ReturnType<typeof useCalendarContext>;
let titles: string[];
function Grab() {
  const value = useCalendarContext();
  useEffect(() => {
    calendar = value;
    const changes = value.pending.map(({ change }) => change);
    titles = view(value.store, snapshot, changes).events.map((event) => event.title);
  });
  return null;
}

const tree = () => (
  <ChangesProvider>
    <CalendarProvider>
      <Grab />
    </CalendarProvider>
  </ChangesProvider>
);

function start(event?: EventView) {
  const rendered = renderWithMessages(tree());
  act(() => calendar.show(snapshot));
  act(() => {
    if (event) return calendar.events.openEvent(event);
    calendar.events.openNew({ day: "2026-12-31", minute: 600 });
  });
  return rendered;
}

const dialog = () => screen.getByRole("dialog");
const field = (label: string) => within(dialog()).getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const press = async (name: string) =>
  act(async () => void fireEvent.click(within(dialog()).getByRole("button", { name })));
const answer = (outcome: Outcome) => vi.mocked(sendChange).mockResolvedValueOnce({ outcome });
const ok = (item: EventView = demo): Outcome => ({
  status: "ok",
  item,
  changed: true,
  changeId: "change",
  versions: [],
});
/** Leaves the next change on its way. Returns how to answer it. */
function hold() {
  let resolve!: (answer: { outcome: Outcome }) => void;
  vi.mocked(sendChange).mockReturnValueOnce(new Promise((done) => (resolve = done)));
  return (outcome: Outcome) => act(async () => resolve({ outcome }));
}
const sent = (call = 0) => vi.mocked(sendChange).mock.calls[call]![0];

describe("the dialog of an event", () => {
  it("creates an event", async () => {
    answer(ok());
    start();
    expect(document.activeElement).toBe(field("Titel"));
    expect(screen.queryByRole("button", { name: "In den Papierkorb" })).toBeNull();
    type("Titel", " Planung ");
    type("Notizen", "Raum 1");
    // Only several days make it an event.
    type("Letzter Tag", "2027-01-01");
    await press("Speichern");
    expect(sent()).toMatchObject({
      type: "create",
      input: { title: "Planung", notes: "Raum 1", start: "2026-12-31T10:00" },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("changes an event, moving the end with the start", async () => {
    answer(ok());
    start(demo);
    type("Beginn", "23:30");
    expect(field("Letzter Tag").value).toBe("2027-01-01");
    expect(field("Ende").value).toBe("00:30");
    await press("Speichern");
    expect(sent()).toMatchObject({
      type: "update",
      id: "Demo",
      input: { start: "2026-12-31T23:30", end: "2027-01-01T00:30", expectedVersion: 1 },
    });
  });

  it("deletes without a question", async () => {
    answer(ok());
    start(demo);
    await press("In den Papierkorb");
    expect(sent()).toEqual({ type: "trash", id: "Demo", input: { expectedVersion: 1 } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("has only days for all day, with the end as the last day", async () => {
    answer(ok());
    start(demo);
    await press("Mehr");
    fireEvent.click(screen.getByRole("switch", { name: "Ganztägig" }));
    expect(screen.queryByLabelText("Beginn")).toBeNull();
    type("Letzter Tag", "2027-01-02");
    await press("Speichern");
    expect(sent()).toMatchObject({
      input: { startDate: "2026-12-31", endDate: "2027-01-02" },
    });
  });

  const line = () => {
    const more = within(dialog()).getByRole("button", { name: "Mehr" });
    return document.getElementById(more.getAttribute("aria-describedby")!)!.textContent;
  };

  it("names whole days, several days and a time past midnight beside More", async () => {
    // The year is left out in the current one.
    const said = () => line()!.replace(/ 20\d\d/g, "");
    start(demo);
    type("Beginn", "23:30");
    expect(said()).toBe("Do., 31. Dez., 23:30–00:30");
    type("Letzter Tag", "2027-01-03");
    expect(said()).toBe("Do., 31. Dez., 23:30 – So., 3. Jan., 00:30");
    await press("Mehr");
    fireEvent.click(screen.getByRole("switch", { name: "Ganztägig" }));
    await press("Mehr");
    // A range of days without times is one of whole days.
    expect(said()).toBe("Do., 31. Dez. – So., 3. Jan.");
    type("Letzter Tag", "2026-12-31");
    expect(said()).toBe("Do., 31. Dez., Ganztägig");
  });

  it("names the zone of the times beside More, if it is another one", () => {
    start({ ...demo, timezone: "America/New_York" } as EventView);
    expect(line()).toContain("America/New_York");
  });

  it("opens the closed More for an error behind it, and focuses the field", async () => {
    start(demo);
    type("Letzter Tag", "2026-12-30");
    const more = within(dialog()).getByRole("button", { name: "Mehr" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await press("Speichern");
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(field("Letzter Tag"));
    expect(sendChange).not.toHaveBeenCalled();
  });

  it("explains errors at their field and focuses the first", async () => {
    start(demo);
    // An earlier time would be on the next day, so only the day can be before.
    type("Letzter Tag", "2026-12-30");
    await press("Speichern");
    const end = field("Letzter Tag");
    expect(end.getAttribute("aria-invalid")).toBe("true");
    const described = document.getElementById(end.getAttribute("aria-describedby")!);
    expect(described?.textContent).toBe("Das Ende liegt vor dem Beginn.");
    expect(document.activeElement).toBe(end);
    type("Titel", "");
    await press("Speichern");
    expect(document.activeElement).toBe(field("Titel"));
    expect(sendChange).not.toHaveBeenCalled();
  });

  it("sends nothing twice on a double click", async () => {
    const finish = hold();
    start(demo);
    type("Titel", "Neu");
    const save = screen.getByRole("button", { name: "Speichern" });
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(sendChange).toHaveBeenCalledTimes(1);
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(field("Titel").readOnly).toBe(true);
    await press("In den Papierkorb");
    expect(sendChange).toHaveBeenCalledTimes(1);
    // The next test waits for its turn in the same queue.
    await finish(ok());
  });

  it("shows a change elsewhere, which the user can take over", async () => {
    const theirs = { ...demo, title: "Fremd", notes: "Andere", version: 2 };
    answer({ status: "conflict", current: theirs });
    start(demo);
    type("Titel", "Meins");
    await press("Speichern");
    const conflict = screen.getByRole("group", { name: "Dieser Termin wurde woanders geändert" });
    expect(conflict.textContent).toContain("Fremd");
    expect(conflict.textContent).toContain("31.");
    expect(document.activeElement).toBe(conflict);
    await press("Neue Version übernehmen");
    expect(field("Titel").value).toBe("Fremd");
    expect(screen.queryByText("Dieser Termin wurde woanders geändert")).toBeNull();
  });

  it("saves over a change elsewhere, or deletes anyway", async () => {
    const theirs = { ...demo, title: "Fremd", version: 2 };
    answer({ status: "conflict", current: theirs });
    answer(ok());
    start(demo);
    type("Titel", "Meins");
    await press("Speichern");
    await press("Meine trotzdem speichern");
    expect(sent(1)).toMatchObject({ input: { title: "Meins", expectedVersion: 2 } });
    expect(screen.queryByRole("dialog")).toBeNull();

    answer({ status: "conflict", current: { ...theirs, version: 3 } });
    answer(ok());
    act(() => calendar.events.openEvent(theirs));
    act(() => calendar.events.openEvent({ ...demo, id: "Other" }));
    await press("In den Papierkorb");
    await press("Trotzdem in den Papierkorb");
    expect(sent(3)).toMatchObject({ type: "trash", input: { expectedVersion: 3 } });
  });

  it("offers to save a deleted event as a new one", async () => {
    answer({ status: "not_found" });
    answer(ok());
    start(demo);
    type("Titel", "Meins");
    await press("Speichern");
    expect(screen.queryByRole("button", { name: "In den Papierkorb" })).toBeNull();
    await press("Als neuen Termin speichern");
    expect(sent(1)).toMatchObject({ type: "create", input: { title: "Meins" } });
  });

  it("asks before it discards input", async () => {
    start(demo);
    type("Titel", "Meins");
    await press("Abbrechen");
    expect(screen.getByText("Deine Eingaben verwerfen?")).not.toBeNull();
    await press("Weiter bearbeiten");
    expect(field("Titel").value).toBe("Meins");
    await press("Abbrechen");
    await press("Verwerfen");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes with the X at once, without saving, and Escape still asks", async () => {
    start(demo);
    type("Titel", "Meins");
    // A half filled field has no value.
    type("Ende", "");
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(screen.getByText("Deine Eingaben verwerfen?")).not.toBeNull();
    settle();
    await press("Schließen");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendChange).not.toHaveBeenCalled();
    // Nothing is left that a reload would lose.
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    act(() => calendar.events.openEvent(demo));
    expect([field("Titel").value, field("Ende").value]).toEqual(["Demo", "11:00"]);
  });

  it("closes with the X over a conflict", async () => {
    answer({ status: "conflict", current: { ...demo, title: "Fremd", version: 2 } });
    start(demo);
    type("Titel", "Meins");
    await press("Speichern");
    settle();
    await press("Schließen");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendChange).toHaveBeenCalledTimes(1);
  });

  it("closes with the X while it saves, and still reports the failure", async () => {
    const finish = hold();
    start(demo);
    type("Titel", "Meins");
    await press("Speichern");
    settle();
    await press("Schließen");
    expect(screen.queryByRole("dialog")).toBeNull();
    await finish({ status: "server_error" });
    expect(within(dialog()).getByRole("alert").textContent).toContain("„Demo“");
    expect(field("Titel").value).toBe("Meins");
    settle();
    await press("Schließen");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the input over an ended session, and hides it at the login", async () => {
    answer({ status: "signed_out" });
    const rendered = start(demo);
    type("Titel", "Meins");
    await press("Speichern");
    const link = screen.getByRole("link", { name: "In neuem Tab anmelden" });
    expect(link.getAttribute("href")).toBe("/login");
    page.path = "/login";
    rendered.rerender(tree());
    expect(screen.queryByRole("dialog")).toBeNull();
    page.path = "/calendar";
    rendered.rerender(tree());
    expect(field("Titel").value).toBe("Meins");
  });

  it("names the zone only if it is another one", () => {
    start(demo);
    expect(screen.queryByText(/Zeiten in/)).toBeNull();
    act(() => calendar.events.close());
    act(() =>
      calendar.events.openEvent(timed("Call", "2026-12-31T09:00", "2026-12-31T10:00", "Asia/Tokyo")),
    );
    expect(screen.getByText("Zeiten in Asia/Tokyo")).not.toBeNull();
  });
});

describe("CalendarProvider", () => {
  it("shows a change at once and takes it back with a message if it fails", async () => {
    const finish = hold();
    start();
    type("Titel", "Planung");
    type("Letzter Tag", "2027-01-01");
    await press("Speichern");
    expect(titles).toEqual(["Planung"]);

    await finish({ status: "server_error" });
    expect(titles).toEqual([]);
    expect(within(dialog()).getByRole("alert").textContent).toContain("„Planung“");
    expect(field("Titel").value).toBe("Planung");
  });

  it("opens nothing before a calendar was on screen", () => {
    renderWithMessages(tree());
    act(() => calendar.events.openNew());
    act(() => calendar.events.openEvent(demo));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
