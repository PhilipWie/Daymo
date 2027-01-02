// @vitest-environment jsdom
// The dialog of a repeating event and of one of its occurrences.
import { act, fireEvent, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DOUBLE_CLICK } from "@/components/ui/double-click";
import { ChangesProvider } from "@/components/changes/changes-provider";
import { renderWithMessages } from "@/test/render";
import { chooseOption } from "@/test/select";

import { loadCalendar, sendChange, type Outcome } from "./api";
import { CalendarProvider, useCalendarContext } from "./calendar-provider";
import { view } from "./state";
import { occurrence, timed } from "./test-events";
import { eventKey, type CalendarSnapshot } from "./types";

vi.mock("next/navigation", () => ({ usePathname: () => "/calendar" }));
// A reload may still be open when the mocks are reset, which brings back these.
vi.mock("./api", () => ({
  sendChange: vi.fn(),
  loadCalendar: vi.fn(async () => ({ status: "offline" })),
}));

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
  vi.mocked(loadCalendar).mockResolvedValue({ status: "offline" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  // Reading is tried again after a pause, which may end after the last test.
  vi.mocked(loadCalendar).mockResolvedValue({ status: "offline" });
});

const { event, series } = occurrence(timed("Kurs", "2026-12-31T10:00", "2026-12-31T11:00"));
const snapshot: CalendarSnapshot = {
  readAt: 1,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  series: { Kurs: series },
  events: [event],
  tasks: [],
};

let calendar: ReturnType<typeof useCalendarContext>;
let shown: [string, string, boolean][];
function Grab() {
  const value = useCalendarContext();
  useEffect(() => {
    calendar = value;
    const changes = value.pending.map(({ change }) => change);
    shown = view(value.store, snapshot, changes).events.map((one) => [
      eventKey(one),
      one.title,
      !!one.pending,
    ]);
  });
  return null;
}

function start(opened = event) {
  renderWithMessages(
    <ChangesProvider>
      <CalendarProvider>
        <Grab />
      </CalendarProvider>
    </ChangesProvider>,
  );
  act(() => calendar.show(snapshot));
  act(() => calendar.events.openEvent(opened, series));
}

const dialog = () => screen.getByRole("dialog");
const field = (label: string) => within(dialog()).getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const press = async (name: string) =>
  act(async () => void fireEvent.click(within(dialog()).getByRole("button", { name })));
const choose = (name: "Nur dieser Termin" | "Ganze Serie") =>
  act(() => void fireEvent.click(within(dialog()).getByRole("radio", { name })));
const answer = (outcome: Outcome) => vi.mocked(sendChange).mockResolvedValueOnce({ outcome });
const ok: Outcome = {
  status: "ok",
  item: series,
  changed: true,
  changeId: "change",
  versions: [],
};
const sent = (call = 0) => vi.mocked(sendChange).mock.calls[call]![0];

describe("the dialog of an occurrence", () => {
  it("starts with only this one, without a rule", () => {
    start();
    expect(field("Nur dieser Termin").checked).toBe(true);
    expect(within(dialog()).queryByLabelText("Wiederholen")).toBeNull();
    expect(screen.queryByRole("button", { name: "Auf die Serie zurücksetzen" })).toBeNull();
    expect(field("Tag").value).toBe("2026-12-31");
  });

  it("shows the series with its own start and rule", () => {
    start();
    choose("Ganze Serie");
    expect(field("Tag").value).toBe("2026-12-24");
    expect(field("Wiederholen").value).toBe("weekly");
    expect(within(dialog()).getByText("Wöchentlich am Donnerstag")).toBeDefined();
  });

  it("keeps what was typed when switching", () => {
    start();
    type("Titel", "Neu");
    type("Beginn", "14:00");
    choose("Ganze Serie");
    expect(field("Titel").value).toBe("Neu");
    expect(field("Tag").value).toBe("2026-12-24");
    expect(field("Beginn").value).toBe("14:00");
    expect(field("Ende").value).toBe("15:00");
    expect(within(dialog()).queryByText(/wurde nicht übernommen/)).toBeNull();
  });

  it("says that a typed day stays behind and brings it back", () => {
    start();
    type("Tag", "2027-01-02");
    choose("Ganze Serie");
    expect(field("Tag").value).toBe("2026-12-24");
    expect(within(dialog()).getByText(/wurde nicht übernommen/)).toBeDefined();
    choose("Nur dieser Termin");
    expect(field("Tag").value).toBe("2027-01-02");
    expect(field("Letzter Tag").value).toBe("2027-01-02");
  });

  it("changes one occurrence at once and rolls back a refusal", async () => {
    let resolve!: (value: { outcome: Outcome }) => void;
    vi.mocked(sendChange).mockReturnValueOnce(new Promise((done) => (resolve = done)));
    start();
    type("Titel", "Neu");
    await press("Speichern");
    expect(sent()).toMatchObject({
      type: "updateOccurrence",
      id: "Kurs",
      date: "2026-12-31",
      input: { title: "Neu", expectedVersion: 1 },
    });
    expect(sent().input).not.toHaveProperty("recurrenceRule");
    expect(shown).toEqual([["Kurs@2026-12-31", "Neu", true]]);
    await act(async () =>
      resolve({ outcome: { status: "invalid", reason: "too_many_exceptions", fields: [] } }),
    );
    expect(shown).toEqual([["Kurs@2026-12-31", "Kurs", false]]);
    expect(within(dialog()).getByText(/zu viele geänderte oder abgesagte/)).toBeDefined();
    expect(field("Titel").value).toBe("Neu");
  });

  it("leaves a series as it is while its change is on the way", async () => {
    let resolve!: (value: { outcome: Outcome }) => void;
    vi.mocked(sendChange).mockReturnValueOnce(new Promise((done) => (resolve = done)));
    start();
    choose("Ganze Serie");
    type("Titel", "Neu");
    await press("Speichern");
    expect(sent()).toMatchObject({ type: "update", id: "Kurs", input: { title: "Neu" } });
    expect(shown).toEqual([["Kurs@2026-12-31", "Kurs", true]]);
    // The queue of changes waits for it.
    await act(async () => resolve({ outcome: ok }));
  });

  it.each([
    ["Nur dieser Termin", { type: "cancelOccurrence", date: "2026-12-31" }],
    ["Ganze Serie", { type: "trash" }],
  ])("asks before deleting: %s", async (choice, request) => {
    answer(ok);
    start();
    await press("In den Papierkorb");
    expect(sendChange).not.toHaveBeenCalled();
    await press(choice);
    expect(sent()).toMatchObject({ ...request, id: "Kurs", input: { expectedVersion: 1 } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("deletes nothing on cancel", async () => {
    start();
    await press("In den Papierkorb");
    const group = within(dialog()).getByRole("group", { name: "Was möchtest du löschen?" });
    await act(async () => void fireEvent.click(within(group).getByText("Abbrechen")));
    expect(sendChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Speichern" })).toBeDefined();
  });

  it("closes with the X while it asks which to delete", async () => {
    start();
    type("Titel", "Neu");
    await press("In den Papierkorb");
    settle();
    await press("Schließen");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendChange).not.toHaveBeenCalled();
    act(() => calendar.events.openEvent(event, series));
    expect(field("Titel").value).toBe("Kurs");
    expect(within(dialog()).queryByRole("group", { name: "Was möchtest du löschen?" })).toBeNull();
  });

  it("names the changed dates that no longer fit, and removes them if asked", async () => {
    const dates = [1, 2, 3, 4, 5, 6, 7].map((day) => `2027-01-0${day}`);
    answer({ status: "invalid", reason: "exceptions_without_occurrence", fields: [], dates });
    answer(ok);
    start();
    choose("Ganze Serie");
    type("Tag", "2026-12-25");
    await press("Speichern");
    expect(within(dialog()).getByText(/05\.01\.2027 und 2 weitere/)).toBeDefined();
    await press("Änderungen entfernen und speichern");
    expect(sent(1)).toMatchObject({ type: "update", input: { dropExceptions: true } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes back to editing instead", async () => {
    answer({
      status: "invalid",
      reason: "exceptions_without_occurrence",
      fields: [],
      dates: ["2027-01-07"],
    });
    start();
    choose("Ganze Serie");
    chooseOption(field("Wiederholen"), "Nie");
    await press("Speichern");
    expect(sent()).toMatchObject({ input: { recurrenceRule: null } });
    await press("Zurück zum Bearbeiten");
    expect(field("Wiederholen").value).toBe("never");
    expect(sendChange).toHaveBeenCalledTimes(1);
  });

  it("keeps More closed, and names the rule of the series beside it", () => {
    start();
    const more = screen.getByRole("button", { name: "Mehr" });
    const line = () => document.getElementById(more.getAttribute("aria-describedby")!)!;
    expect(line().textContent).not.toContain("Wöchentlich");
    choose("Ganze Serie");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(line().textContent).toContain("Wöchentlich am Donnerstag");
  });

  it("resets a changed occurrence", async () => {
    answer(ok);
    start({ ...event, changed: true });
    await press("Auf die Serie zurücksetzen");
    expect(sent()).toMatchObject({ type: "resetOccurrence", id: "Kurs", date: "2026-12-31" });
  });

  it("shows the occurrence that was changed elsewhere", async () => {
    const current = { ...series, version: 2 };
    answer({ status: "conflict", current, occurrence: { ...event, title: "Anders", version: 2 } });
    answer(ok);
    start();
    type("Titel", "Meins");
    await press("Speichern");
    expect(within(dialog()).getByText("Anders")).toBeDefined();
    await press("Meine trotzdem speichern");
    expect(sent(1)).toMatchObject({
      type: "updateOccurrence",
      input: { title: "Meins", expectedVersion: 2 },
    });
  });
});

describe("the dialog of an occurrence, at its edges", () => {
  const escape = () => act(() => calendar.events.close());

  it("switches the scope with a cleared start date, both ways", () => {
    start();
    choose("Ganze Serie");
    type("Tag", "");
    choose("Nur dieser Termin");
    expect(field("Nur dieser Termin").checked).toBe(true);
    expect(field("Tag").value).toBe("2026-12-31");
    choose("Ganze Serie");
    expect(field("Ganze Serie").checked).toBe(true);
    expect(field("Tag").value).toBe("");

    choose("Nur dieser Termin");
    type("Tag", "");
    choose("Ganze Serie");
    choose("Nur dieser Termin");
    expect(field("Tag").value).toBe("");
  });

  it("keeps a title that the other one has already", () => {
    start({ ...event, title: "Exam", changed: true });
    choose("Ganze Serie");
    type("Titel", "Exam");
    choose("Nur dieser Termin");
    expect(field("Titel").value).toBe("Exam");
    // Closing still asks: the series does not have it yet.
    escape();
    expect(screen.getByRole("dialog")).toBeDefined();
    escape();
    choose("Ganze Serie");
    expect(field("Titel").value).toBe("Exam");
  });

  it("keeps a lost change of one occurrence when saving the series", async () => {
    answer({ status: "offline" });
    answer(ok);
    start();
    type("Titel", "Neu");
    await press("Speichern");
    choose("Ganze Serie");
    expect(field("Titel").value).toBe("Neu");
    await press("Speichern");
    expect(sent(1)).toMatchObject({ type: "update", id: "Kurs", input: { title: "Neu" } });
    expect(sent(1)).not.toHaveProperty("input.dropExceptions");
  });

  it.each([
    ["Nur dieser Termin", "cancelOccurrence", "Trotzdem entfernen"],
    [null, "resetOccurrence", "Trotzdem zurücksetzen"],
  ])("asks after a change elsewhere before %s / %s", async (choice, type_, again) => {
    const current = { ...series, version: 2 };
    answer({ status: "conflict", current, occurrence: { ...event, title: "Anders", version: 2 } });
    answer(ok);
    start({ ...event, changed: true });
    if (choice) {
      await press("In den Papierkorb");
      await press(choice);
    } else {
      await press("Auf die Serie zurücksetzen");
    }
    expect(within(dialog()).getByText("Anders")).toBeDefined();
    await press(again);
    expect(sent(1)).toMatchObject({ type: type_, input: { expectedVersion: 2 } });
  });

  it("does not speak of the trash if it no longer repeats", async () => {
    const current = { ...series, recurrenceRule: undefined, version: 2 };
    answer({ status: "conflict", current });
    start({ ...event, changed: true });
    await press("Auf die Serie zurücksetzen");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(/wiederholt sich nicht mehr/)).toBeDefined();
    expect(screen.queryByText(/Papierkorb verschoben/)).toBeNull();
  });

  it("shows the series as it is now when switching after a conflict", async () => {
    const daily = { ...series, title: "Kurs neu", recurrenceRule: "FREQ=DAILY", version: 2 };
    const now = { ...event, title: "Kurs neu", version: 2 };
    answer({ status: "conflict", current: daily, occurrence: now });
    answer(ok);
    start();
    choose("Ganze Serie");
    choose("Nur dieser Termin");
    type("Notizen", "Meine");
    await press("Speichern");
    choose("Ganze Serie");
    expect(field("Titel").value).toBe("Kurs neu");
    expect(field("Wiederholen").value).toBe("daily");
    await press("Speichern");
    expect(sent(1)).toMatchObject({ type: "update", input: { notes: "Meine" } });
    expect(sent(1).input).not.toHaveProperty("recurrenceRule");
    expect(sent(1).input).not.toHaveProperty("title");
  });

  it("keeps the length of a series whose start was cleared before switching", () => {
    start();
    choose("Ganze Serie");
    type("Tag", "");
    choose("Nur dieser Termin");
    choose("Ganze Serie");
    type("Tag", "2026-12-26");
    expect(field("Letzter Tag").value).toBe("2026-12-26");
  });

  it("goes back from an open question on Escape, without any input", async () => {
    start();
    await press("In den Papierkorb");
    escape();
    expect(within(dialog()).getByRole("button", { name: "Speichern" })).toBeDefined();
    escape();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendChange).not.toHaveBeenCalled();
  });
});

describe("the dialog of a new event", () => {
  it("sends the rule, and none without a repetition", async () => {
    answer(ok);
    start();
    act(() => calendar.events.close());
    act(() => calendar.events.openNew({ day: "2026-12-31", minute: 600 }));
    type("Titel", "Probe");
    chooseOption(field("Wiederholen"), "Benutzerdefiniert");
    chooseOption(field("Endet"), "Nach einer Anzahl");
    type("Anzahl der Wiederholungen", "3");
    const summary = dialog().querySelector("[data-repeat-summary]")!;
    expect(summary.textContent).toContain("insgesamt 3 Mal");
    await press("Speichern");
    expect(sent()).toMatchObject({
      type: "create",
      input: { recurrenceRule: "FREQ=WEEKLY;COUNT=3" },
    });
  });
});
