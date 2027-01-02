// @vitest-environment jsdom
// A new entry of the calendar is a task, with the providers of the app and a
// mocked server.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DOUBLE_CLICK } from "@/components/ui/double-click";
import { sendUndo } from "@/components/changes/api";
import { ChangesProvider } from "@/components/changes/changes-provider";
import { TasksProvider, useTaskState } from "@/features/tasks/tasks-provider";
import type { Snapshot } from "@/features/tasks/types";
import { renderWithMessages } from "@/test/render";
import { chooseOption, optionsOf } from "@/test/select";

import { loadCalendar } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import type { CalendarSnapshot, CalendarView as View } from "./types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn() }));
// Mocked without imports of them, which only their own features may have.
const { sendTask, loadSnapshot } = vi.hoisted(() => ({
  sendTask: vi.fn(),
  loadSnapshot: vi.fn(),
}));
vi.mock("@/features/tasks/api", () => ({ loadSnapshot, sendChange: sendTask }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

// Thursday, 31 December 2026, 14:00 in Berlin.
const now = Date.parse("2026-12-31T13:00:00Z");

const project = (name: string, archived = false) => ({
  id: name,
  name,
  color: "#64748b",
  position: 1,
  archived,
  version: 1,
  openCount: 0,
  taskCount: 0,
});
const tasks: Snapshot = {
  readAt: now,
  meta: {
    projects: [project("Home"), project("Old", true)],
    tags: [],
    inboxOpen: 0,
    timeZone: "Europe/Berlin",
  },
  lists: { inbox: { open: [], completed: [], completedTotal: 0 } },
};
const calendar: CalendarSnapshot = {
  readAt: now,
  from: "2026-12-28",
  to: "2027-01-03",
  timeZone: "Europe/Berlin",
  tasks: [],
};

beforeAll(() => {
  // jsdom has none, and the tag field scrolls its list.
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ["Date"] });
  vi.mocked(loadCalendar).mockResolvedValue({ status: "signed_out" });
  loadSnapshot.mockResolvedValue(tasks);
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await answered();
  vi.resetAllMocks();
});

function Inbox() {
  const state = useTaskState(tasks, "inbox");
  return (
    <ul data-testid="inbox">
      {state.lists.inbox?.open.map((task) => (
        <li key={task.id}>{task.title}</li>
      ))}
    </ul>
  );
}

function show(view: View = "week", timeZone = "Europe/Berlin") {
  return renderWithMessages(
    <ChangesProvider>
        <TasksProvider>
          <CalendarProvider>
            <Inbox />
            <CalendarView
              snapshot={{ ...calendar, timeZone }}
              address={{ view, date: "2026-12-31" }}
              followsToday={false}
              now={now}
            />
          </CalendarProvider>
        </TasksProvider>
    </ChangesProvider>,
  );
}

const answered = () => act(() => new Promise<void>((done) => setTimeout(done, 20)));
const dialog = () => screen.getByRole("dialog");
const field = (name: string) => dialog().querySelector<HTMLInputElement>(`[name="${name}"]`);
const type = (name: string, value: string) => fireEvent.change(field(name)!, { target: { value } });
const typeIn = (label: string, value: string) =>
  fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
const combobox = (name: string) => within(dialog()).getByRole("combobox", { name });
const projectList = () => combobox("Projekt");
const more = () => within(dialog()).getByRole("button", { name: "Mehr" });
const repeat = (option: string) => chooseOption(within(dialog()).getByLabelText("Wiederholen"), option);
async function press(name: string | RegExp) {
  fireEvent.click(within(dialog()).getByRole("button", { name }));
  await answered();
}
async function openNew() {
  fireEvent.click(screen.getByRole("button", { name: "Neuer Eintrag" }));
  await answered();
}
async function titled(title = "Steuer") {
  show();
  await openNew();
  type("title", title);
}
const listed = () => within(screen.getByTestId("inbox")).queryAllByRole("listitem");
const sentTask = (call = 0) =>
  (sendTask.mock.calls[call]![0] as { type: "create"; input: Record<string, unknown> }).input;
const ok = {
  outcome: {
    status: "ok" as const,
    item: {
      id: "t",
      title: "Steuer",
      notes: "",
      priority: "none",
      status: "open",
      dueDate: "2026-12-31",
      dueTime: "15:00",
      estimateMinutes: 60,
      recurrenceRule: null,
      projectId: null,
      tags: [],
      subtasks: [],
      version: 1,
    },
    changed: true,
    changeId: "change-1",
    versions: [],
  },
};
describe("the form of a new entry", () => {
  it("shows title, project and subtasks, and the rest under More", async () => {
    show();
    await openNew();
    expect(within(dialog()).getByRole("heading").textContent).toBe("Neue Aufgabe");
    expect(document.activeElement).toBe(field("title"));
    expect(within(dialog()).queryByRole("radio")).toBeNull();
    const start = ["dueDate", "dueTime", "estimateMinutes"].map((name) => field(name)!.value);
    expect(start).toEqual(["2026-12-31", "15:00", "60"]);
    expect(more().getAttribute("aria-expanded")).toBe("false");
    for (const name of ["title", "projectId", "subtasks"]) {
      expect(field(name)!.closest("[hidden]")).toBeNull();
    }
    const behind = ["dueDate", "dueTime", "estimateMinutes", "notes", "priority", "repeat"];
    for (const name of behind) expect(field(name)!.closest("[hidden]")).not.toBeNull();
    const order = [field("title")!, projectList(), field("subtasks")!, more(), field("dueDate")!];
    const after = (a: Element, b: Element) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
    order.slice(1).forEach((next, index) => expect(after(order[index]!, next)).toBeTruthy());
    fireEvent.click(projectList());
    expect(optionsOf(projectList()).map((option) => option.textContent)).toEqual(["Eingang", "Home"]);
  });

  it("stores it as a task with its time and length, on one press, with Undo", async () => {
    let answer!: (value: typeof ok) => void;
    sendTask.mockReturnValue(new Promise((done) => (answer = done)));
    await titled();
    const save = within(dialog()).getByRole("button", { name: "Speichern" });
    fireEvent.click(save);
    fireEvent.click(save);
    await answered();

    expect(sendTask).toHaveBeenCalledTimes(1);
    expect(sentTask()).toMatchObject({
      title: "Steuer",
      projectId: null,
      dueDate: "2026-12-31",
      dueTime: "15:00",
      estimateMinutes: 60,
    });
    expect(listed().map((item) => item.textContent)).toEqual(["Steuer"]);
    expect(screen.getByRole("button", { name: /Steuer.*15:00/, hidden: true })).toBeTruthy();

    await act(async () => answer(ok));
    await answered();
    expect(screen.queryByRole("dialog")).toBeNull();
    vi.mocked(sendUndo).mockResolvedValue({ outcome: { status: "ok", changeId: "u", versions: [] } });
    fireEvent.click(screen.getByRole("button", { name: /Rückgängig/ }));
    await answered();
    expect(vi.mocked(sendUndo).mock.calls[0]![0]).toMatchObject({ changeId: "change-1" });
  });

  it("has the clock of the user, also if the browser is elsewhere", async () => {
    show("week", "America/New_York");
    await openNew();
    type("title", "Anruf");
    sendTask.mockResolvedValue(ok);
    await press("Speichern");
    // 13:00 UTC is 08:00 there, and the next full hour is 09:00.
    expect(sentTask()).toMatchObject({
      dueDate: "2026-12-31",
      dueTime: "09:00",
      estimateMinutes: 60,
    });
  });

  it("says beside More what is set there, while it is closed", async () => {
    await titled();
    const line = () => {
      const id = more().getAttribute("aria-describedby");
      return id ? document.getElementById(id)!.textContent : null;
    };
    expect(line()).toContain("15:00");
    fireEvent.click(more());
    expect(line()).toBeNull();
    type("notes", "Belege");
    chooseOption(combobox("Priorität"), "Hoch");
    fireEvent.change(combobox("Tags"), { target: { value: "amt" } });
    fireEvent.click(more());
    for (const part of ["Notizen", "Priorität: Hoch", "#amt"]) expect(line()).toContain(part);
    fireEvent.click(more());
    type("dueDate", "2027-01-02");
    repeat("Täglich");
    fireEvent.click(more());
    expect(line()).toContain("Täglich");
  });

  it("is saved by Enter in the title", async () => {
    await titled();
    sendTask.mockResolvedValue(ok);
    fireEvent.submit(field("title")!.form!);
    await answered();
    expect(sentTask()).toMatchObject({ title: "Steuer" });
  });

  it.each(["row", "month"] as const)("without a time from the %s has only a due date", async (from) => {
    show(from === "month" ? "month" : "week");
    const place =
      from === "month"
        ? document.querySelector('[aria-labelledby="month-2027-01-02"]')!
        : screen
            .getByRole("region", { name: "Donnerstag, 31. Dezember, Heute" })
            .querySelector("[data-above]")!;
    fireEvent(place, new MouseEvent("pointerdown", { bubbles: true }));
    fireEvent.click(place);
    await answered();
    fireEvent.click(more());
    expect(field("dueTime")!.value).toBe("");
    type("title", "Miete");
    sendTask.mockResolvedValue(ok);
    await press("Speichern");
    expect(sentTask()).toMatchObject({ dueDate: from === "month" ? "2027-01-02" : "2026-12-31" });
    expect(sentTask()).toMatchObject({ dueTime: null });
    expect(sentTask()).not.toHaveProperty("estimateMinutes");
  });

  it("sends the last day of a task over whole days, and no time", async () => {
    await titled();
    fireEvent.click(more());
    fireEvent.click(within(dialog()).getByRole("checkbox", { name: "Ganztägig" }));
    type("lastDate", "2027-01-02");
    sendTask.mockResolvedValue(ok);
    await press("Speichern");
    expect(sentTask()).toMatchObject({
      dueDate: "2026-12-31",
      lastDate: "2027-01-02",
      dueTime: null,
    });
  });

  it("keeps what can be entered for a task under More, and sends it", async () => {
    await titled();
    chooseOption(projectList(), "Home");
    fireEvent.click(more());
    type("notes", "Belege");
    chooseOption(combobox("Priorität"), "Hoch");
    fireEvent.change(combobox("Tags"), { target: { value: "amt" } });
    typeIn("Unteraufgaben", "Ordner");
    fireEvent.click(more());
    fireEvent.click(more());
    expect(field("notes")!.value).toBe("Belege");
    sendTask.mockResolvedValue(ok);
    await press("Speichern");
    expect(sentTask()).toMatchObject({
      projectId: "Home",
      notes: "Belege",
      priority: "high",
      tagNames: ["amt"],
      subtasks: [{ title: "Ordner" }],
    });
  });

  it("opens More for an error in it", async () => {
    await titled();
    fireEvent.click(more());
    fireEvent.click(within(dialog()).getByRole("checkbox", { name: "Ganztägig" }));
    type("lastDate", "2026-12-01");
    fireEvent.click(more());
    await press("Speichern");
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(field("lastDate")!.getAttribute("aria-invalid")).toBe("true");
    expect(sendTask).not.toHaveBeenCalled();
  });

  it("asks before it discards what was chosen", async () => {
    show();
    await openNew();
    chooseOption(projectList(), "Home");
    await press("Schließen");
    expect(within(dialog()).getByRole("button", { name: /verwerfen/i })).toBeTruthy();
    vi.setSystemTime(Date.now() + DOUBLE_CLICK + 1);
    await press("Schließen");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendTask).not.toHaveBeenCalled();
  });
});

describe("saving that fails", () => {
  it("takes the task back and keeps the input", async () => {
    sendTask.mockResolvedValue({ outcome: { status: "offline" } });
    await titled();
    chooseOption(projectList(), "Home");
    fireEvent.click(more());
    type("notes", "Belege");
    await press("Speichern");
    expect(listed()).toEqual([]);
    expect([field("title")!.value, field("notes")!.value]).toEqual(["Steuer", "Belege"]);
    expect(field("projectId")!.value).toBe("Home");
    expect(within(dialog()).getByRole("alert")).toBeTruthy();
  });

  it("sends the same IDs again after a lost answer", async () => {
    sendTask.mockResolvedValueOnce({ outcome: { status: "timeout" } });
    sendTask.mockResolvedValue({ outcome: { ...ok.outcome, changed: false, changeId: null } });
    await titled();
    typeIn("Unteraufgaben", "Ordner");
    await press("Speichern");
    await press("Speichern");
    expect(sentTask(1)).toEqual(sentTask(0));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("saves changes after a lost answer to the task that the server has", async () => {
    sendTask.mockResolvedValueOnce({ outcome: { status: "timeout" } });
    sendTask.mockResolvedValue({ outcome: { ...ok.outcome, changed: false } });
    await titled();
    await press("Speichern");
    type("title", "Steuer 2");
    await press("Speichern");
    expect(sendTask.mock.calls[2]![0]).toMatchObject({
      type: "update",
      id: "t",
      input: { title: "Steuer 2", expectedVersion: 1 },
    });
  });

  it("takes a project that is gone out of the form, and says so", async () => {
    sendTask.mockResolvedValue({
      outcome: { status: "invalid", reason: "project_not_found", fields: ["projectId"] },
    });
    await titled();
    chooseOption(projectList(), "Home");
    await press("Speichern");
    expect(field("projectId")!.value).toBe("");
    expect(within(dialog()).getByRole("alert").textContent).toContain("Projekt");
    expect(field("title")!.value).toBe("Steuer");
  });

  it("keeps the input when the session has ended", async () => {
    sendTask.mockResolvedValue({ outcome: { status: "signed_out" } });
    await titled();
    await press("Speichern");
    expect(within(within(dialog()).getByRole("alert")).getByRole("link")).toBeTruthy();
    expect(field("title")!.value).toBe("Steuer");
  });
});

/** An answer that comes after the time limit. The clock has to run for this. */
function held() {
  vi.useFakeTimers({ now, shouldAdvanceTime: true });
  let answer!: (value: unknown) => void;
  const request = new Promise((done) => (answer = done));
  const late = async (value: unknown) => {
    await act(async () => answer(value));
    await answered();
  };
  return { request, late };
}
const timeOut = async () => {
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  await answered();
};
describe("an attempt without an answer", () => {
  it("of a task closes the form when its late answer arrives", async () => {
    const { request, late } = held();
    sendTask.mockReturnValue(request);
    await titled();
    await press("Speichern");
    await timeOut();
    expect(field("title")!.value).toBe("Steuer");
    await late(ok);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a late answer to a second attempt", () => {
  it("keeps the changed input when the server has the first one", async () => {
    const answers: ((value: unknown) => void)[] = [];
    vi.useFakeTimers({ now, shouldAdvanceTime: true });
    sendTask.mockImplementation(() => new Promise((done) => answers.push(done)));
    await titled();
    await press("Speichern");
    await timeOut();
    type("title", "Steuer 2");
    await press("Speichern");
    await timeOut();

    await act(async () => answers[1]!({ outcome: { ...ok.outcome, changed: false } }));
    await answered();
    // The input is not dropped. Saved again, the server says that it has the task.
    expect(field("title")!.value).toBe("Steuer 2");
    expect(within(dialog()).getByRole("alert")).toBeTruthy();
    await act(async () => answers.forEach((done) => done({ outcome: { status: "offline" } })));
    await answered();
  });
});

describe("a late answer to an attempt with former IDs", () => {
  it.each([
    ["new", true],
    ["known", false],
  ])("leaves the newer attempt as it is (%s)", async (_, changed) => {
    const answers: ((value: unknown) => void)[] = [];
    vi.useFakeTimers({ now, shouldAdvanceTime: true });
    sendTask.mockImplementation(() => new Promise((done) => answers.push(done)));
    await titled();
    await press("Speichern");
    await timeOut();
    // The server has the first one, so the form takes new IDs.
    type("title", "Steuer 2");
    await press("Speichern");
    await act(async () => answers[1]!({ outcome: { ...ok.outcome, changed: false } }));
    await answered();
    await press("Speichern");
    await timeOut();
    type("title", "Steuer 3");

    await act(async () => answers[0]!({ outcome: { ...ok.outcome, changed } }));
    await answered();
    await press("Speichern");
    expect(sentTask(3).id).toBe(sentTask(2).id);
    // Nothing stays open, which would hold back what comes after.
    await act(async () => answers.forEach((done) => done({ outcome: { status: "offline" } })));
    await answered();
  });
});
