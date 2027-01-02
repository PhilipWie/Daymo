// @vitest-environment jsdom
// The form of a series, of all its dates or of one, with the real providers and a
// mocked server.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { renderWithMessages } from "@/test/render";

import { asDate } from "./dates";
import { TasksProvider, useTasks } from "./tasks-provider";
import { all, inbox, type Snapshot, type TaskView } from "./types";
import { InboxView } from "./views";

const api = vi.hoisted(() => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("./api", () => api);
vi.mock("@/lib/changes/send-queue", async (original) => ({
  ...(await original<object>()),
  sharedQueue: (attempt: () => Promise<unknown>) => attempt(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

beforeAll(() => {
  Element.prototype.checkVisibility = () => true;
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));
  api.loadSnapshot.mockResolvedValue({ status: "offline" });
  api.sendChange.mockReturnValue(new Promise(() => {}));
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  // A closed dialog steps back in the history, which would reach the next test.
  await act(() => new Promise<void>((done) => setTimeout(done, 20)));
});

const now = Date.parse("2030-05-10T10:00:00Z");

const task = (id: string, more: Partial<TaskView> = {}): TaskView => ({
  id,
  title: id,
  notes: "",
  priority: "none",
  status: "open",
  dueDate: null,
  dueTime: null,
  recurrenceRule: null,
  recurrenceStart: null,
  projectId: null,
  parentId: null,
  tags: [],
  subtasks: [],
  position: 1,
  createdAt: "2030-01-01T00:00:00.000Z",
  version: 1,
  ...more,
});

/** As a list has it: with the date that it shows. */
const series = task("Serie", {
  dueDate: "2030-05-13",
  recurrenceRule: "FREQ=WEEKLY",
  recurrenceStart: "2030-05-06",
  nextDate: "2030-05-20",
  subtasks: [task("Teil", { parentId: "Serie" })],
});
const next = { ...series, dueDate: "2030-05-20", nextDate: "2030-05-27", version: 2 };

const snapshot = (open: TaskView[], readAt = 1): Snapshot => {
  const list = { open, completed: [], completedTotal: 0, more: false };
  return {
    readAt,
    lists: { [inbox]: list, [all]: list },
    meta: { projects: [], tags: [], inboxOpen: open.length, timeZone: "Europe/Berlin" },
  };
};
const ok = (item: TaskView, open: TaskView[]) => ({
  outcome: { status: "ok", item, changed: true, changeId: "c", versions: [] },
  snapshot: snapshot(open, 2),
});

let tasks: ReturnType<typeof useTasks>;

function Page({ shown }: { shown: TaskView }) {
  const current = useTasks();
  useEffect(() => {
    tasks = current;
  });
  return <InboxView snapshot={snapshot([shown])} timeZone="Europe/Berlin" now={now} />;
}

const show = (shown = series) =>
  renderWithMessages(
    <ChangesProvider>
      <TasksProvider>
        <Page shown={shown} />
      </TasksProvider>
    </ChangesProvider>,
  );

const panel = () => document.querySelector<HTMLElement>("[data-task-panel]")!;
const form = () => document.querySelector<HTMLDialogElement>("dialog[open]") ?? panel();
const root = () => within(form());
const field = (name: string) => form().querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const row = () =>
  document.querySelector<HTMLElement>('[data-section] [data-task="Serie"] [data-title]')!;
const press = (name: string | RegExp) => fireEvent.click(root().getByRole("button", { name }));
const enter = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const pick = (label: string, option: string) => {
  fireEvent.click(root().getByRole("combobox", { name: label }));
  fireEvent.click(root().getByRole("option", { name: option, hidden: true }));
};
const choose = (label: string) => fireEvent.click(root().getByRole("radio", { name: label }));
const save = () => press("Speichern");
const sent = (call: number) => api.sendChange.mock.calls[call]![0];
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** The panel of the series, with all its dates. */
function openAll() {
  show();
  act(() => row().focus());
  fireEvent.click(row());
  press("Mehr");
}
/** The dialog of one date, as the calendar opens it. */
function openDate(date = "2030-05-13") {
  show();
  act(() => tasks.openTask(asDate(series, date)));
  press("Mehr");
}

/** Half typed: no value, and the browser says that the input is no date. */
function halfType(name: string) {
  enter(name, "");
  Object.defineProperty(field(name), "validity", { value: { badInput: true } });
}

describe("saving all dates", () => {
  const anew = { dueDate: "2030-05-13", restartSeries: true };

  it("counts the series from the shown date with another rule", () => {
    openAll();
    pick("Wiederholen", "Täglich");
    expect(form().textContent).toContain("Die Serie zählt ab diesem Tag.");
    save();
    expect(sent(0).input).toMatchObject({ ...anew, recurrenceRule: "FREQ=DAILY" });
    expect(sent(0).input).not.toHaveProperty("occurrenceDate");
  });

  it("counts it from there with another last day", () => {
    openAll();
    expect(form().textContent).not.toContain("Die Serie zählt");
    enter("lastDate", "2030-05-14");
    expect(form().textContent).toContain("Die Serie zählt ab diesem Tag.");
    save();
    expect(sent(0).input).toMatchObject({ ...anew, lastDate: "2030-05-14" });
  });

  it("leaves one task on the shown day without a repetition", () => {
    openAll();
    pick("Wiederholen", "Nie");
    expect(form().textContent).toContain("Es bleibt eine Aufgabe an diesem Tag.");
    save();
    expect(sent(0).input).toMatchObject({ dueDate: "2030-05-13", recurrenceRule: null });
  });

  it("sends no day with a new title or time", () => {
    openAll();
    enter("title", "Neu");
    // A time ends the whole day.
    expect(field("wholeDay").checked).toBe(true);
    enter("dueTime", "09:00");
    expect(field("wholeDay").checked).toBe(false);
    save();
    expect(sent(0).input).toMatchObject({ title: "Neu", dueTime: "09:00" });
    expect(sent(0).input).not.toHaveProperty("dueDate");
    expect(sent(0).input).not.toHaveProperty("restartSeries");
  });

  it("does not save a half typed last day", () => {
    openAll();
    enter("title", "Neu");
    halfType("lastDate");
    save();
    expect(api.sendChange).not.toHaveBeenCalled();
    expect(field("lastDate").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field("lastDate"));
  });

  it("drops an invalid length when the task takes the whole day", () => {
    openAll();
    fireEvent.click(field("wholeDay"));
    enter("estimateMinutes", "x");
    fireEvent.click(field("wholeDay"));
    expect(field("estimateMinutes").value).toBe("");
    enter("title", "Neu");
    save();
    expect(api.sendChange).toHaveBeenCalledTimes(1);
  });
});

describe("one date of a series", () => {
  it("sends the date and no rule", () => {
    openDate();
    enter("title", "Neu");
    save();
    expect(sent(0).input).toEqual({
      title: "Neu",
      occurrenceDate: "2030-05-13",
      expectedVersion: 1,
    });
  });

  it("cannot lose its day, and has no repetition", () => {
    openDate();
    expect(root().queryByRole("button", { name: "Datum entfernen" })).toBeNull();
    expect(root().queryByRole("combobox", { name: "Wiederholen" })).toBeNull();
    expect(root().getByRole("button", { name: "Mehr" }).parentElement!.textContent).not.toContain(
      "Wöchentlich",
    );
    enter("dueDate", "");
    fireEvent.blur(field("dueDate"));
    save();
    expect(api.sendChange).not.toHaveBeenCalled();
    expect(form().textContent).toContain("Ein Termin einer Serie braucht einen Tag.");
    expect(document.activeElement).toBe(field("dueDate"));
  });

  it("shows the subtasks of the series, which can only be ticked", () => {
    openDate();
    expect(form().textContent).toContain("Unteraufgaben gelten für alle Termine.");
    expect(root().queryByRole("textbox", { name: /Neue Unteraufgabe/ })).toBeNull();
    expect(root().queryByRole("button", { name: "Teil" })).toBeNull();
    expect(form().querySelector("[data-handle]")).toBeNull();
    fireEvent.click(root().getByRole("checkbox", { name: /Teil/ }));
    expect(sent(0)).toMatchObject({ type: "complete", id: "Teil" });
  });

  it("ticks nothing for another date than the lists show", () => {
    openDate("2030-05-27");
    fireEvent.click(root().getByRole("checkbox", { name: /Teil/ }));
    expect(api.sendChange).not.toHaveBeenCalled();
  });

  it("does not add what was typed for all dates", () => {
    openDate();
    choose("Alle Termine");
    fireEvent.change(root().getByRole("textbox", { name: /Neue Unteraufgabe/ }), {
      target: { value: "Noch eine" },
    });
    choose("Nur diesen Termin");
    expect(form().textContent).toContain("„Noch eine“ ist noch nicht hinzugefügt.");
    enter("title", "Neu");
    save();
    expect(api.sendChange).toHaveBeenCalledTimes(1);
    expect(sent(0).type).toBe("update");
  });

  it("sends all again after a lost answer, as the date may be a task of its own", async () => {
    const skipped = { ...next, dueDate: "2030-05-20" };
    api.sendChange
      .mockResolvedValueOnce({ outcome: { status: "timeout" } })
      .mockResolvedValueOnce({
        outcome: { status: "conflict", current: { ...series, version: 2 } },
        snapshot: snapshot([skipped], 2),
      });
    openDate();
    enter("title", "Neu");
    save();
    await settle();
    // Back to the title that the series still has.
    enter("title", "Serie");
    save();
    await settle();
    expect(api.sendChange).toHaveBeenCalledTimes(3);
    expect(sent(2).input).toEqual({
      title: "Serie",
      occurrenceDate: "2030-05-13",
      expectedVersion: 2,
    });
  });

  it("asks which to delete, and gives the focus back", () => {
    openDate();
    press("In den Papierkorb");
    press("Zurück");
    expect(document.activeElement).toBe(
      root().getByRole("button", { name: "In den Papierkorb" }),
    );
    press("In den Papierkorb");
    press("Nur diesen Termin");
    expect(sent(0).input).toEqual({ occurrenceDate: "2030-05-13", expectedVersion: 1 });
  });

  it("keeps the choice of the form when deleting fails", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "offline" } });
    openDate();
    press("In den Papierkorb");
    press("Alle Termine");
    expect(sent(0).input).not.toHaveProperty("occurrenceDate");
    await settle();
    expect(root().getByRole<HTMLInputElement>("radio", { name: "Nur diesen Termin" }).checked).toBe(
      true,
    );
  });
});

describe("completing the shown date", () => {
  it("shows the next one in the list and the panel at once, and acts on it", async () => {
    api.sendChange.mockResolvedValueOnce(ok(series, [next]));
    openAll();
    press("Als erledigt markieren");
    expect(sent(0).input).toMatchObject({ occurrenceDate: "2030-05-13" });
    expect(field("dueDate").value).toBe("2030-05-20");
    expect(row().closest("[data-task]")!.textContent).toContain("20.05.2030");
    await settle();
    expect(field("dueDate").value).toBe("2030-05-20");
    press("Als erledigt markieren");
    expect(sent(1).input).toMatchObject({ occurrenceDate: "2030-05-20" });
  });

  it("stays on its date with input, as a completed one", async () => {
    api.sendChange.mockResolvedValueOnce(ok(series, [next]));
    openAll();
    enter("title", "Neu");
    press("Als erledigt markieren");
    await settle();
    expect(field("title").value).toBe("Neu");
    expect(field("dueDate").value).toBe("2030-05-13");
    expect(root().getByRole("button", { name: "Wieder öffnen" })).toBeTruthy();
    save();
    expect(sent(1).input).toMatchObject({ title: "Neu" });
    expect(sent(1).input).not.toHaveProperty("dueDate");
  });
});

describe("a dialog whose date is completed", () => {
  const complete = () => press("Als erledigt markieren");
  /** The dialog of the whole series. */
  function openDialog() {
    show();
    act(() => tasks.openTask(series));
    press("Mehr");
  }

  /** Saving a new rule starts at the shown date, and the hint says so. */
  function startsAtShownDate(call: number) {
    expect(field("dueDate").value).toBe("2030-05-13");
    pick("Wiederholen", "Täglich");
    expect(form().textContent).toContain("Die Serie zählt ab dem 20.05.2030.");
    save();
    expect(sent(call).input).toMatchObject({ dueDate: "2030-05-20", restartSeries: true });
  }

  it("keeps its input and does not start from the completed day", async () => {
    api.sendChange.mockResolvedValueOnce(ok(series, [next]));
    openDialog();
    enter("title", "Neu");
    complete();
    await settle();
    expect(field("title").value).toBe("Neu");
    startsAtShownDate(1);
  });

  it.each([
    ["dialog", () => openDate()],
    [
      "panel",
      () => {
        openAll();
        choose("Nur diesen Termin");
      },
    ],
  ])("shows the date of the %s as completed with input about it alone", async (_, open) => {
    api.sendChange.mockResolvedValueOnce(ok(series, [next]));
    open();
    enter("title", "Neu");
    complete();
    await settle();
    expect(field("dueDate").value).toBe("2030-05-13");
    expect(root().getByRole("button", { name: "Wieder öffnen" })).toBeTruthy();
    save();
    expect(sent(1).input).toMatchObject({ title: "Neu", occurrenceDate: "2030-05-13" });
  });

  it("does so for a date that the lists do not show", async () => {
    api.sendChange.mockResolvedValueOnce(ok(series, [series]));
    openDate("2030-05-27");
    enter("title", "Neu");
    complete();
    await settle();
    expect(field("dueDate").value).toBe("2030-05-27");
    expect(root().getByRole("button", { name: "Wieder öffnen" })).toBeTruthy();
  });

  it("stays also after a save that failed", async () => {
    api.sendChange
      .mockResolvedValueOnce({ outcome: { status: "timeout" } })
      .mockResolvedValueOnce(ok(series, [next]));
    openDialog();
    enter("title", "Neu");
    save();
    await settle();
    complete();
    await settle();
    startsAtShownDate(2);
    expect(sent(2).input).toMatchObject({ title: "Neu" });
  });

  it("shows the series as completed after its last date", async () => {
    const last = { ...series, nextDate: null };
    const ended = { ...last, status: "completed" as const, version: 2 };
    api.sendChange.mockResolvedValueOnce(ok(ended, []));
    show(last);
    act(() => row().focus());
    fireEvent.click(row());
    complete();
    await settle();
    expect(root().getByRole("button", { name: "Wieder öffnen" })).toBeTruthy();
  });
});

describe("what was lost of one of the two", () => {
  it("does not go with the other", async () => {
    api.sendChange.mockResolvedValueOnce({ outcome: { status: "timeout" } });
    openDate();
    enter("dueDate", "2030-05-15");
    save();
    await settle();
    enter("dueDate", "2030-05-13");
    choose("Alle Termine");
    enter("title", "Neu");
    expect(form().textContent).not.toContain("Die Serie zählt");
    save();
    expect(sent(1).input).not.toHaveProperty("dueDate");
    expect(sent(1).input).not.toHaveProperty("restartSeries");
  });
});

describe("an editor with something at stake stays on its date", () => {
  /** The lists as the server has them after a change elsewhere. */
  const reload = (shown: TaskView, readAt = 3) =>
    act(() => tasks.receive(snapshot([shown], readAt)));

  it("trashes the same date again after a lost answer", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "timeout" } });
    openAll();
    choose("Nur diesen Termin");
    press("In den Papierkorb");
    press("Nur diesen Termin");
    await settle();
    reload(next);
    await settle();
    expect(field("dueDate").value).toBe("2030-05-13");
    press("In den Papierkorb");
    press("Nur diesen Termin");
    expect(sent(1).input).toMatchObject({ occurrenceDate: "2030-05-13" });
  });

  it("deletes the date shown when it is completed while the question is open", async () => {
    openAll();
    press("In den Papierkorb");
    reload(next);
    await settle();
    press("Nur diesen Termin");
    expect(sent(0).input).toMatchObject({ occurrenceDate: "2030-05-13" });
  });

  it("keeps a day that was typed back after a lost save", async () => {
    api.sendChange.mockResolvedValueOnce({ outcome: { status: "timeout" } });
    openAll();
    enter("dueDate", "2030-05-15");
    save();
    await settle();
    enter("dueDate", "2030-05-13");
    reload(next);
    await settle();
    expect(field("dueDate").value).toBe("2030-05-13");
    save();
    expect(sent(1).input).toMatchObject({ dueDate: "2030-05-13", restartSeries: true });
  });

  it("shows a date that no list has as open again after a failed completion", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "offline" } });
    openDate("2030-05-27");
    enter("title", "Neu");
    press("Als erledigt markieren");
    await settle();
    expect(root().getByRole("button", { name: "Als erledigt markieren" })).toBeTruthy();
  });

  it("shows it as open again after an undo", async () => {
    api.sendChange.mockResolvedValueOnce(ok(series, [series]));
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        result: {
          status: "ok",
          changeId: "u",
          versions: [{ id: "Serie", from: 2, to: 3 }],
        },
        tasks: snapshot([series], 4),
      }),
    );
    openDate("2030-05-27");
    enter("title", "Neu");
    press("Als erledigt markieren");
    await settle();
    expect(root().getByRole("button", { name: "Wieder öffnen" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rückgängig", hidden: true }));
    await settle();
    await settle();
    expect(root().getByRole("button", { name: "Als erledigt markieren" })).toBeTruthy();
  });
});

describe("saving all dates with what the server has", () => {
  const conflict = (current: TaskView) => ({
    outcome: { status: "conflict", current },
    snapshot: snapshot([current], 3),
  });

  it("sends a day that was set back after a lost save, and says saved only then", async () => {
    // The server has the 15th, of which the answer was lost.
    const moved = { ...series, dueDate: "2030-05-15", nextDate: "2030-05-22", version: 2 };
    api.sendChange
      .mockResolvedValueOnce({ outcome: { status: "timeout" } })
      .mockResolvedValueOnce(conflict(moved));
    openAll();
    enter("dueDate", "2030-05-15");
    save();
    await settle();
    enter("dueDate", "2030-05-13");
    save();
    await settle();
    expect(api.sendChange).toHaveBeenCalledTimes(3);
    expect(sent(2).input).toMatchObject({
      dueDate: "2030-05-13",
      restartSeries: true,
      expectedVersion: 2,
    });
    expect(screen.queryByText(/gespeichert/)).toBeNull();
  });

  it("does not start at a date that was completed and opened again", async () => {
    api.sendChange
      .mockResolvedValueOnce(ok(series, [next]))
      .mockResolvedValueOnce(ok(series, [next]));
    openAll();
    enter("title", "Neu");
    press("Als erledigt markieren");
    await settle();
    press("Wieder öffnen");
    await settle();
    pick("Wiederholen", "Täglich");
    expect(form().textContent).toContain("Die Serie zählt ab dem 20.05.2030.");
    pick("Wiederholen", "Nie");
    expect(form().textContent).toContain("Es bleibt eine Aufgabe am 20.05.2030.");
    pick("Wiederholen", "Täglich");
    save();
    expect(sent(2).input).toMatchObject({ dueDate: "2030-05-20", restartSeries: true });
  });

  it.each(["Meine trotzdem speichern", "Neue Version übernehmen"])(
    "knows after a conflict that the date is completed: %s",
    async (answer) => {
      api.sendChange.mockResolvedValueOnce(conflict({ ...series, title: "Fremd", version: 2 }));
      show();
      act(() => tasks.openTask({ ...asDate(series, "2030-05-06"), status: "completed" }));
      press("Mehr");
      choose("Alle Termine");
      enter("title", "Neu");
      save();
      await settle();
      press(answer);
      expect(root().getByRole("button", { name: "Wieder öffnen" })).toBeTruthy();
    },
  );

  it("trashes the same date after a conflict and a reload", async () => {
    api.sendChange.mockResolvedValueOnce(conflict({ ...series, title: "Fremd", version: 2 }));
    openAll();
    press("In den Papierkorb");
    press("Nur diesen Termin");
    await settle();
    act(() => tasks.receive(snapshot([next], 4)));
    await settle();
    press("Trotzdem in den Papierkorb");
    expect(sent(1).input).toMatchObject({ occurrenceDate: "2030-05-13" });
  });
});

describe("a conflict of a series that is open since before the shown date", () => {
  // The answer has the shown date, as the lists, and not the first open one.
  const theirs = { ...series, title: "Fremd", version: 2 };

  it.each(["Meine trotzdem speichern", "Neue Version übernehmen"])(
    "starts a new rule at the shown date after: %s",
    async (answer) => {
      api.sendChange.mockResolvedValueOnce({
        outcome: { status: "conflict", current: theirs },
        snapshot: snapshot([theirs], 3),
      });
      openAll();
      enter("title", "Neu");
      save();
      await settle();
      if (answer === "Neue Version übernehmen") {
        press(answer);
        pick("Wiederholen", "Täglich");
        save();
      } else {
        pick("Wiederholen", "Täglich");
        press(answer);
      }
      expect(sent(1).input).toMatchObject({ dueDate: "2030-05-13", restartSeries: true });
    },
  );

  it("is a plain task once the rule is gone elsewhere", async () => {
    const plain = { ...theirs, recurrenceRule: null, recurrenceStart: null };
    api.sendChange.mockResolvedValueOnce({
      outcome: { status: "conflict", current: plain },
      snapshot: snapshot([plain], 3),
    });
    openAll();
    enter("title", "Neu");
    save();
    await settle();
    expect(root().queryByRole("radio")).toBeNull();
    press("Neue Version übernehmen");
    press("In den Papierkorb");
    expect(sent(1).input).not.toHaveProperty("occurrenceDate");
    expect(sent(1).type).toBe("trash");
  });
});
