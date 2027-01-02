// @vitest-environment jsdom
// The panel beside a list, with the real providers and a mocked server.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { TaskFocusContext, type TaskFocus } from "@/features/focus/task-focus";
import { renderWithMessages } from "@/test/render";

import { AllTasksView } from "./all-tasks";
import { TasksProvider, useTasks } from "./tasks-provider";
import { all, inbox, type Snapshot, type TaskView } from "./types";
import { InboxView } from "./views";

const api = vi.hoisted(() => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("./api", () => api);
// Without the queue of the app, so that an unanswered change of one test does
// not hold back the next one.
vi.mock("@/lib/changes/send-queue", async (original) => ({
  ...(await original<object>()),
  sharedQueue: (attempt: () => Promise<unknown>) => attempt(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

// The width of the window, as `matchMedia` tells it.
const screenSize = { wide: true, listeners: new Set<() => void>() };
function resize(wide: boolean) {
  act(() => {
    screenSize.wide = wide;
    screenSize.listeners.forEach((listener) => listener());
  });
}

beforeAll(() => {
  Element.prototype.checkVisibility = () => true;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  vi.resetAllMocks();
  screenSize.wide = true;
  screenSize.listeners.clear();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return screenSize.wide;
    },
    addEventListener: (_: string, listener: () => void) => screenSize.listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      screenSize.listeners.delete(listener),
  }));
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

const part = task("Teil", { parentId: "Erste" });
const first = task("Erste", { subtasks: [part] });
const second = task("Zweite", { position: 2 });

const snapshot = (open: TaskView[], readAt = 1): Snapshot => {
  const list = { open, completed: [], completedTotal: 0, more: false };
  return {
    readAt,
    lists: { [inbox]: list, [all]: list },
    meta: { projects: [], tags: [], inboxOpen: open.length, timeZone: "Europe/Berlin" },
  };
};
const ok = (item: TaskView, open: TaskView[], readAt = 2) => ({
  outcome: { status: "ok", item, changed: true, changeId: "c", versions: [] },
  snapshot: snapshot(open, readAt),
});

let tasks: ReturnType<typeof useTasks>;
let leave: () => void;

function Page({ view }: { view: "inbox" | "all" }) {
  const current = useTasks();
  const [gone, setGone] = useState(false);
  useEffect(() => {
    tasks = current;
    leave = () => setGone(true);
  });
  const View = view === "inbox" ? InboxView : AllTasksView;
  return gone ? null : (
    <View snapshot={snapshot([first, second])} timeZone="Europe/Berlin" now={now} />
  );
}

const show = (view: "inbox" | "all" = "inbox") =>
  renderWithMessages(
    <ChangesProvider>
      <TasksProvider>
        <Page view={view} />
      </TasksProvider>
    </ChangesProvider>,
  );

const panel = () => document.querySelector<HTMLElement>("[data-task-panel]")!;
const inPanel = () => within(panel());
const row = (title: string) =>
  document.querySelector<HTMLElement>(`[data-section] [data-task="${title}"] [data-title]`)!;
const choose = (title: string) => {
  act(() => row(title).focus());
  fireEvent.click(row(title));
};
const titleField = () => inPanel().getByRole<HTMLInputElement>("textbox", { name: "Titel" });
const type = (value: string) => fireEvent.change(titleField(), { target: { value } });
const save = () => fireEvent.click(inPanel().getByRole("button", { name: /^(Speichern|Als neue Aufgabe speichern)/ }));
const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]");
const dialogTitle = () =>
  within(dialog()!).getByRole<HTMLInputElement>("textbox", { name: "Titel" }).value;
const chosen = () =>
  [...document.querySelectorAll("[data-section] [aria-current=true]")].map((other) =>
    other.closest("[data-task]")!.getAttribute("data-task"),
  );
const heading = () => inPanel().getByRole("heading", { level: 2 });
const empty = () => inPanel().queryByText(/Wähle eine Aufgabe/);
const question = () => inPanel().queryByText("Deine Eingaben verwerfen?");
const press = (name: string) => fireEvent.click(inPanel().getByRole("button", { name }));
const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
const sent = (call: number) => api.sendChange.mock.calls[call]![0];

describe("the order of the form", () => {
  const dated = task("Erste", {
    subtasks: [part],
    notes: "Belege",
    dueDate: "2030-05-13",
    dueTime: "17:00",
    estimateMinutes: 90,
    recurrenceRule: "FREQ=WEEKLY",
    recurrenceStart: "2030-05-13",
    priority: "high",
  });
  const follows = (elements: Element[]) =>
    elements.slice(1).forEach((next, index) => {
      const position = elements[index]!.compareDocumentPosition(next);
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

  it.each([
    ["panel", true],
    ["dialog", false],
  ])("is closed in the %s with fields set, and says what they are", (_, wide) => {
    screenSize.wide = wide;
    show();
    act(() => tasks.receive(snapshot([dated, second], 2)));
    if (wide) choose("Erste");
    else act(() => tasks.openTask(dated));
    const root = within(wide ? panel() : dialog()!);
    const field = (name: string) => (wide ? panel() : dialog()!).querySelector(`[name="${name}"]`)!;

    const more = root.getByRole("button", { name: "Mehr" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    const line = document.getElementById(more.getAttribute("aria-describedby")!)!;
    expect(line.textContent).toBe(
      "Mo., 13. Mai 2030, 17:00–18:30 · Notizen · Wöchentlich am Montag · Priorität: Hoch",
    );
    for (const name of ["dueDate", "dueTime", "estimateMinutes", "notes", "priority", "repeat"]) {
      expect(field(name).closest("[hidden]")).not.toBeNull();
    }

    const title = field("title");
    const project = root.getByRole("combobox", { name: "Projekt" });
    const parts = root.getByRole("heading", { name: /^Unteraufgaben/ });
    const complete = () => root.getByRole("button", { name: "Als erledigt markieren" });
    const trash = root.getByRole("button", { name: "In den Papierkorb" });
    const save = root.getByRole("button", { name: "Speichern" });
    // The panel keeps the actions in view, the dialog has them under "More".
    if (wide) follows([title, project, parts, complete(), trash, more, field("dueDate"), save]);
    else {
      expect(root.queryByRole("button", { name: "Als erledigt markieren" })).toBeNull();
      fireEvent.click(more);
      follows([title, project, parts, more, field("dueDate"), field("notes"), complete(), trash, save]);
    }
  });

  it.each([
    ["2020-05-13", "Zuletzt geplant: "],
    ["2090-05-13", "Geplant: "],
  ])("says in the line whether the block of %s is past", (date, words) => {
    const planned = {
      blockId: "block-1",
      startsAt: `${date}T12:00:00.000Z`,
      endsAt: `${date}T12:30:00.000Z`,
      version: 1,
      more: 2,
    };
    show();
    act(() => tasks.receive(snapshot([task("Erste", { planned }), second], 2)));
    choose("Erste");
    const more = within(panel()).getByRole("button", { name: "Mehr" });
    const line = document.getElementById(more.getAttribute("aria-describedby")!)!.textContent!;
    expect(line.startsWith(words)).toBe(true);
    expect(line.endsWith("+2")).toBe(true);
  });

  it.each([
    ["FREQ=WEEKLY", "2030-05-14", "Wöchentlich am Montag", "Wöchentlich am Dienstag"],
    ["FREQ=MONTHLY", "2030-05-20", "Monatlich am 13.", "Monatlich am 20."],
  ])("names %s from the start of the series, until it starts again", (rule, date, kept, moved) => {
    const repeating = task("Erste", {
      dueDate: "2030-05-13",
      recurrenceRule: rule,
      recurrenceStart: "2030-05-13",
    });
    show();
    act(() => tasks.receive(snapshot([repeating, second], 2)));
    choose("Erste");
    const more = () => inPanel().getByRole("button", { name: "Mehr" });
    const line = () => document.getElementById(more().getAttribute("aria-describedby")!)!;
    const inside = () => panel().querySelector("[data-repeat-summary]")!;
    press("Mehr");
    fireEvent.change(panel().querySelector('[name="dueDate"]')!, { target: { value: date } });
    expect(inside().textContent).toContain(kept);
    press("Mehr");
    expect(line().textContent).toContain(kept);
    press("Mehr");
    fireEvent.click(panel().querySelector('[name="restart"]')!);
    expect(inside().textContent).toContain(moved);
    press("Mehr");
    expect(line().textContent).toContain(moved);
  });

  it("opens More for an error in it, and puts the focus there", () => {
    show();
    choose("Erste");
    press("Mehr");
    const minutes = panel().querySelector<HTMLInputElement>('[name="estimateMinutes"]')!;
    fireEvent.change(minutes, { target: { value: "abc" } });
    press("Mehr");
    save();
    const more = inPanel().getByRole("button", { name: "Mehr" });
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(minutes);
    expect(api.sendChange).not.toHaveBeenCalled();
  });
});

describe("without room for two columns", () => {
  it("has no panel and opens the dialog", () => {
    screenSize.wide = false;
    show();
    choose("Erste");
    expect(panel()).toBeNull();
    expect(dialogTitle()).toBe("Erste");
  });

  it("keeps an open dialog when the window gets wider", () => {
    screenSize.wide = false;
    show();
    choose("Erste");
    resize(true);
    expect(dialogTitle()).toBe("Erste");
    expect(empty()).toBeTruthy();
  });
});

describe.each(["inbox", "all"] as const)("the panel of %s", (view) => {
  it("shows the chosen task, marks its row and takes the focus", () => {
    show(view);
    expect(empty()).toBeTruthy();
    choose("Erste");

    expect(dialog()).toBeNull();
    expect(screen.getByRole("region", { name: "Erste" })).toBe(panel());
    expect(titleField().value).toBe("Erste");
    expect(document.activeElement).toBe(heading());
    expect(chosen()).toEqual(["Erste"]);
  });
});

describe("choosing another task", () => {
  it("replaces a task without input", () => {
    show();
    choose("Erste");
    choose("Zweite");
    expect(titleField().value).toBe("Zweite");
    expect(chosen()).toEqual(["Zweite"]);
    expect(question()).toBeNull();
  });

  it("only moves the focus for the same task, and keeps its input", () => {
    show();
    choose("Erste");
    type("Neu");
    choose("Erste");
    expect(titleField().value).toBe("Neu");
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(heading());
  });

  it("asks before it discards input, and keeping stays", () => {
    show();
    choose("Erste");
    type("Neu");
    choose("Zweite");
    expect(question()).toBeTruthy();
    expect(titleField().value).toBe("Neu");
    expect(chosen()).toEqual(["Erste"]);

    press("Weiter bearbeiten");
    expect(question()).toBeNull();
    expect(titleField().value).toBe("Neu");
    expect(document.activeElement).toBe(titleField());
  });

  it("opens the task that was asked for after discarding", () => {
    show();
    choose("Erste");
    type("Neu");
    choose("Zweite");
    press("Verwerfen");
    expect(titleField().value).toBe("Zweite");
    expect(document.activeElement).toBe(heading());
    expect(api.sendChange).not.toHaveBeenCalled();
  });

  it("keeps what is typed to add a subtask, without asking", () => {
    show();
    choose("Erste");
    const add = () => inPanel().getByRole<HTMLInputElement>("textbox", { name: /Neue Unteraufgabe/ });
    fireEvent.change(add(), { target: { value: "Rest" } });
    choose("Zweite");
    expect(titleField().value).toBe("Zweite");
    choose("Erste");
    expect(add().value).toBe("Rest");
  });

  it("lets a save go on, and shows its dialog only if it fails", async () => {
    let answer: (value: unknown) => void = () => {};
    api.sendChange.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    choose("Erste");
    type("Neu");
    save();
    choose("Zweite");
    expect(titleField().value).toBe("Zweite");
    expect(dialog()).toBeNull();

    await act(async () => answer({ outcome: { status: "offline" } }));
    expect(dialogTitle()).toBe("Neu");
    expect(titleField().value).toBe("Zweite");
  });

  it("shows nothing after a save that went through", async () => {
    let answer: (value: unknown) => void = () => {};
    api.sendChange.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    choose("Erste");
    type("Neu");
    save();
    choose("Zweite");
    const saved = { ...first, title: "Neu", version: 2 };
    await act(async () => answer(ok(saved, [saved, second])));
    expect(dialog()).toBeNull();
    expect(titleField().value).toBe("Zweite");
  });
});

describe("closing", () => {
  it.each([
    ["the X", () => press("Schließen")],
    ["Escape", escape],
  ])("with %s empties a clean panel and gives the focus back to the row", (_, close) => {
    show();
    choose("Erste");
    close();
    expect(empty()).toBeTruthy();
    expect(document.activeElement).toBe(row("Erste"));
    expect(chosen()).toEqual([]);
  });

  it.each([
    ["the X", () => press("Schließen")],
    ["Escape", escape],
  ])("with %s asks about input", (_, close) => {
    show();
    choose("Erste");
    type("Neu");
    close();
    expect(question()).toBeTruthy();
    expect(titleField().value).toBe("Neu");

    press("Verwerfen");
    expect(empty()).toBeTruthy();
    expect(document.activeElement).toBe(row("Erste"));
  });

  it("leaves Escape to a list that is open", () => {
    show();
    choose("Erste");
    const project = inPanel().getByRole("combobox", { name: "Projekt" });
    act(() => project.focus());
    fireEvent.click(project);
    escape();
    expect(empty()).toBeNull();
    expect(project.getAttribute("aria-expanded")).toBe("false");
  });
});

describe.each([
  ["leaving the page", () => act(() => leave())],
  ["narrowing the window", () => resize(false)],
])("on %s", (_, go) => {
  it("puts input into a dialog", () => {
    show();
    choose("Erste");
    type("Neu");
    go();
    expect(panel()).toBeNull();
    expect(dialogTitle()).toBe("Neu");
  });

  it("shows nothing for a task without input", () => {
    show();
    choose("Erste");
    go();
    expect(dialog()).toBeNull();
  });

  it("lets a save go on, and shows its dialog only if it fails", async () => {
    let answer: (value: unknown) => void = () => {};
    api.sendChange.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    choose("Erste");
    type("Neu");
    save();
    go();
    expect(dialog()).toBeNull();

    await act(async () => answer({ outcome: { status: "offline" } }));
    expect(dialogTitle()).toBe("Neu");
  });

  it.each([
    ["conflict", { current: { ...first, title: "Anders", version: 2 } }, /woanders geändert/],
    ["not_found", {}, /Als neue Aufgabe speichern/],
  ])("shows the dialog for a late %s", async (status, more, text) => {
    let answer: (value: unknown) => void = () => {};
    api.sendChange.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    choose("Erste");
    type("Neu");
    save();
    go();
    await act(async () => answer({ outcome: { status, ...more } }));
    expect(dialogTitle()).toBe("Neu");
    expect(dialog()!.textContent).toMatch(text);
  });

  it("puts a conflict into a dialog", async () => {
    const current = { ...first, title: "Anders", version: 2 };
    api.sendChange.mockResolvedValue({ outcome: { status: "conflict", current } });
    show();
    choose("Erste");
    type("Neu");
    await act(async () => save());
    go();
    expect(dialogTitle()).toBe("Neu");
    expect(within(dialog()!).getByText("Diese Aufgabe wurde woanders geändert")).toBeTruthy();
  });

  it("puts a failed save into a dialog, with what it said", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "offline" } });
    show();
    choose("Erste");
    type("Neu");
    await act(async () => save());
    go();
    expect(dialogTitle()).toBe("Neu");
    expect(within(dialog()!).getByText(/Daymo ist nicht erreichbar/)).toBeTruthy();
  });
});

describe("saving", () => {
  it("shows a failure in the panel and keeps the input", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "offline" } });
    show();
    choose("Erste");
    type("Neu");
    await act(async () => save());
    expect(inPanel().getByText(/Daymo ist nicht erreichbar/)).toBeTruthy();
    expect(titleField().value).toBe("Neu");
    expect(dialog()).toBeNull();
  });

  it("keeps the task with its new values, and sends the new version next", async () => {
    const saved = { ...first, title: "Neu", version: 2 };
    api.sendChange.mockResolvedValueOnce(ok(saved, [saved, second]));
    show();
    choose("Erste");
    type("Neu");
    await act(async () => save());

    expect(titleField().value).toBe("Neu");
    expect(screen.getByRole("region", { name: "Neu" })).toBe(panel());
    expect(screen.getByRole("button", { name: "Rückgängig" })).toBeTruthy();

    type("Neuer");
    save();
    expect(sent(1).input).toMatchObject({ title: "Neuer", expectedVersion: 2 });
  });

  it("asks about a conflict in the panel", async () => {
    const current = { ...first, title: "Anders", version: 2 };
    api.sendChange.mockResolvedValue({
      outcome: { status: "conflict", current },
      snapshot: snapshot([current, second], 2),
    });
    show();
    choose("Erste");
    type("Neu");
    await act(async () => save());
    expect(inPanel().getByText("Diese Aufgabe wurde woanders geändert")).toBeTruthy();
    expect(titleField().value).toBe("Neu");
    expect(dialog()).toBeNull();
  });

  it("offers to create a task anew that is gone elsewhere", async () => {
    api.sendChange.mockResolvedValue({
      outcome: { status: "not_found" },
      snapshot: snapshot([second], 2),
    });
    show();
    choose("Erste");
    type("Neu");
    await act(async () => save());
    expect(titleField().value).toBe("Neu");
    expect(inPanel().getByRole("button", { name: "Als neue Aufgabe speichern" })).toBeTruthy();

    api.sendChange.mockReturnValue(new Promise(() => {}));
    save();
    expect(sent(1)).toMatchObject({ type: "create", input: { title: "Neu" } });
    expect(titleField().value).toBe("Neu");
  });
});

it("forgets a removed repetition once that is saved", async () => {
  const weekly = task("Erste", {
    dueDate: "2030-05-13",
    recurrenceRule: "FREQ=WEEKLY",
    recurrenceStart: "2030-05-13",
  });
  const saved = { ...task("Erste"), version: 2 };
  api.sendChange.mockResolvedValueOnce(ok(saved, [saved, second]));
  show();
  act(() => tasks.receive(snapshot([weekly, second], 2)));
  choose("Erste");
  press("Mehr");
  press("Datum entfernen");
  await act(async () => save());
  expect(sent(0).input).toMatchObject({ dueDate: null, recurrenceRule: null });

  fireEvent.change(panel().querySelector('[name="dueDate"]')!, { target: { value: "2030-05-20" } });
  save();
  expect(sent(1).input.dueDate).toBe("2030-05-20");
  expect(sent(1).input.recurrenceRule ?? null).toBeNull();
});

it("lets input stay open on the way to the timer, which a dialog then has", () => {
  const session = { taskId: "Erste" } as TaskFocus["session"];
  const focus: TaskFocus = {
    session,
    confirmed: session,
    changes: 0,
    busy: false,
    focusOn: vi.fn(),
    offerFinish: () => undefined,
  };
  renderWithMessages(
    <ChangesProvider>
      <TaskFocusContext value={focus}>
        <TasksProvider>
          <Page view="all" />
        </TasksProvider>
      </TaskFocusContext>
    </ChangesProvider>,
  );
  choose("Erste");
  type("Neu");

  // True if nothing held the link back.
  const toTimer = () => fireEvent.click(panel().querySelector("a[data-focus-task]")!);
  expect(toTimer()).toBe(true);
  // Nor does the question about the input.
  escape();
  expect(question()).toBeTruthy();
  expect(toTimer()).toBe(true);
  act(() => leave());
  expect(dialogTitle()).toBe("Neu");
});

it("says in the list of all tasks that a subtask still waits to be added", () => {
  show("all");
  choose("Erste");
  const line = () => row("Erste").textContent;
  expect(line()).not.toContain("Unteraufgabe");
  const add = inPanel().getByRole("textbox", { name: /Neue Unteraufgabe/ });
  fireEvent.change(add, { target: { value: "Rest" } });
  choose("Zweite");
  expect(line()).toContain("Unteraufgabe noch nicht hinzugefügt");
});

describe("a change elsewhere", () => {
  const renamed = { ...first, title: "Anders", version: 2 };

  it("is followed without input, so that a later edit finds no conflict", () => {
    show();
    choose("Erste");
    act(() => tasks.receive(snapshot([renamed, second], 2)));
    expect(titleField().value).toBe("Anders");

    type("Neu");
    save();
    expect(sent(0).input).toMatchObject({ title: "Neu", expectedVersion: 2 });
  });

  it("replaces no input", () => {
    show();
    choose("Erste");
    type("Neu");
    act(() => tasks.receive(snapshot([renamed, second], 2)));
    expect(titleField().value).toBe("Neu");
    save();
    expect(sent(0).input).toMatchObject({ expectedVersion: 1 });
  });

  it("is followed when the task is completed in the list", () => {
    show();
    choose("Erste");
    fireEvent.click(screen.getByRole("checkbox", { name: "Erledigt: Erste" }));
    expect(titleField().value).toBe("Erste");
    expect(inPanel().queryByRole("button", { name: /Einplanen/ })).toBeNull();
    expect(chosen()).toEqual(["Erste"]);
  });
});

describe("the rows of the inbox", () => {
  it("pass the focus to a subtask that takes its completed task back", () => {
    const done = task("Fertig", {
      status: "completed",
      subtasks: [task("Rest", { status: "completed", parentId: "Fertig" })],
    });
    show();
    const shown = snapshot([first, second], 2);
    shown.lists[inbox] = { open: [first, second], completed: [done], completedTotal: 1 };
    act(() => tasks.receive(shown));

    const box = () => screen.getByRole("checkbox", { name: "Erledigt: Rest" });
    act(() => box().focus());
    fireEvent.click(box());

    expect(box().closest("[data-section]")!.getAttribute("data-section")).toBe("open");
    expect(document.activeElement).toBe(box());
  });
});

describe("the trash", () => {
  it("empties the panel and moves the focus to the neighbouring row", async () => {
    api.sendChange.mockResolvedValue(ok(first, [second]));
    show();
    choose("Erste");
    const button = inPanel().getByRole("button", { name: "In den Papierkorb" });
    act(() => button.focus());
    await act(async () => fireEvent.click(button));
    expect(empty()).toBeTruthy();
    expect(document.activeElement).toBe(row("Zweite"));
  });

  it("shows a failure in the panel", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "offline" } });
    show();
    choose("Erste");
    await act(async () => press("In den Papierkorb"));
    expect(inPanel().getByText(/Daymo ist nicht erreichbar/)).toBeTruthy();
    expect(titleField().value).toBe("Erste");
  });
});

describe("a dialog above the panel", () => {
  it("opens for a subtask and leaves the panel as it is", () => {
    show();
    choose("Erste");
    type("Neu");
    press("Teil");
    expect(dialogTitle()).toBe("Teil");
    expect(titleField().value).toBe("Neu");

    fireEvent.keyDown(within(dialog()!).getByRole("textbox", { name: "Titel" }), {
      key: "Escape",
    });
    expect(dialog()).toBeNull();
    expect(titleField().value).toBe("Neu");
    expect(question()).toBeNull();
  });

  it("stays in front when the panel goes", () => {
    show();
    choose("Erste");
    type("Neu");
    act(() => tasks.openNew());
    resize(false);
    expect(dialog()!.textContent).toContain("Neue Aufgabe");
    fireEvent.keyDown(within(dialog()!).getByRole("textbox", { name: "Titel" }), {
      key: "Escape",
    });
    expect(dialogTitle()).toBe("Neu");
  });
});
it("opens More for an error of the server in a dialog, and puts the focus there", async () => {
  screenSize.wide = false;
  api.sendChange.mockResolvedValue({
    outcome: { status: "invalid", reason: "recurrence_without_date", fields: [] },
    snapshot: snapshot([first, second], 2),
  });
  show();
  act(() => tasks.openTask(first));
  const inDialog = () => within(dialog()!);
  fireEvent.change(inDialog().getByRole("textbox", { name: "Titel" }), { target: { value: "Neu" } });
  await act(async () => void fireEvent.click(inDialog().getByRole("button", { name: "Speichern" })));
  await act(() => new Promise<void>((done) => setTimeout(done, 20)));
  const more = inDialog().getByRole("button", { name: "Mehr" });
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement?.closest("[hidden]")).toBeNull();
  expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true");
});
