// @vitest-environment jsdom
// A new task from the calendar, with the providers of the app and a mocked server.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DOUBLE_CLICK } from "@/components/ui/double-click";
import { sendUndo } from "@/components/changes/api";
import { ChangesProvider } from "@/components/changes/changes-provider";
import { PlanningProvider } from "@/features/planning/planning-provider";
import type { BlockRequest } from "@/features/planning/types";
import { TasksProvider, useTaskState } from "@/features/tasks/tasks-provider";
import type { Snapshot } from "@/features/tasks/types";
import { renderWithMessages } from "@/test/render";
import { chooseOption, optionsOf } from "@/test/select";

import { loadCalendar, sendChange } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarView } from "./calendar-view";
import type { CalendarSnapshot, CalendarView as View } from "./types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/calendar" }));
vi.mock("./api", () => ({ loadCalendar: vi.fn(), sendChange: vi.fn() }));
// Mocked without imports of them, which only their own features may have.
const { sendBlock, sendTask, loadSnapshot } = vi.hoisted(() => ({
  sendBlock: vi.fn(),
  sendTask: vi.fn(),
  loadSnapshot: vi.fn(),
}));
vi.mock("@/features/planning/api", () => ({ sendBlock, loadBlockTask: vi.fn() }));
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

function show(view: View = "week") {
  return renderWithMessages(
    <ChangesProvider>
      <PlanningProvider>
        <TasksProvider>
          <CalendarProvider>
            <Inbox />
            <CalendarView
              snapshot={calendar}
              address={{ view, date: "2026-12-31" }}
              followsToday={false}
              now={now}
            />
          </CalendarProvider>
        </TasksProvider>
      </PlanningProvider>
    </ChangesProvider>,
  );
}

const answered = () => act(() => new Promise<void>((done) => setTimeout(done, 20)));
const dialog = () => screen.getByRole("dialog");
const field = (name: string) => dialog().querySelector<HTMLInputElement>(`[name="${name}"]`);
const type = (name: string, value: string) => fireEvent.change(field(name)!, { target: { value } });
const projectList = () => within(dialog()).getByRole("combobox", { name: "Projekt" });
const radio = (name: string) => within(dialog()).getByRole<HTMLInputElement>("radio", { name });
async function choose(name: "Termin" | "Aufgabe") {
  act(() => radio(name).focus());
  fireEvent.click(radio(name));
  await answered();
}
async function press(name: string | RegExp) {
  fireEvent.click(within(dialog()).getByRole("button", { name }));
  await answered();
}
async function openNew() {
  fireEvent.click(screen.getByRole("button", { name: "Neuer Eintrag" }));
  await answered();
}
const listed = () => within(screen.getByTestId("inbox")).queryAllByRole("listitem");
const sentBlock = (call = 0) =>
  sendBlock.mock.calls[call]![0] as Extract<BlockRequest, { type: "createWithTask" }>;
const ok = {
  outcome: {
    status: "ok" as const,
    item: { id: "b", taskId: "t", version: 1, startsAt: "", endsAt: "" },
    changed: true,
    changeId: "change-1",
    versions: [],
  },
};

describe("the choice of a new entry", () => {
  it("keeps what was typed, both ways", async () => {
    show();
    await openNew();
    expect(radio("Termin").checked).toBe(true);
    expect(within(dialog()).getByRole("group", { name: "Art des Eintrags" })).toBeTruthy();
    type("title", "Steuer");
    type("notes", "Belege");
    type("startTime", "16:00");
    type("endTime", "18:00");
    chooseOption(within(dialog()).getByLabelText("Wiederholen"), "Täglich");

    await choose("Aufgabe");
    expect(document.activeElement).toBe(radio("Aufgabe"));
    expect(within(dialog()).getByRole("heading").textContent).toBe("Neue Aufgabe");
    expect([field("title")!.value, field("notes")!.value]).toEqual(["Steuer", "Belege"]);
    expect([field("startTime")!.value, field("minutes")!.value]).toEqual(["16:00", "120"]);
    fireEvent.click(projectList());
    expect(optionsOf(projectList()).map((option) => option.textContent)).toEqual(["Eingang", "Home"]);
    chooseOption(projectList(), "Home");
    await press("45 Min.");

    await choose("Termin");
    expect(within(dialog()).getByRole("heading").textContent).toBe("Neuer Termin");
    expect([field("endTime")!.value, field("title")!.value]).toEqual(["16:45", "Steuer"]);
    expect(within(dialog()).getByLabelText<HTMLButtonElement>("Wiederholen").value).toBe("daily");

    await choose("Aufgabe");
    expect(field("projectId")!.value).toBe("Home");
    expect(field("minutes")!.value).toBe("45");
  });

  it("asks before discarding a task", async () => {
    show();
    await openNew();
    await choose("Aufgabe");
    type("minutes", "15");
    await press("Abbrechen");
    expect(within(dialog()).getByRole("button", { name: /verwerfen/i })).toBeTruthy();
  });

  it("closes a task with the X at once, without saving", async () => {
    show();
    await openNew();
    await choose("Aufgabe");
    type("title", "Steuer");
    type("minutes", "15");
    await press("Abbrechen");
    vi.setSystemTime(Date.now() + DOUBLE_CLICK + 1);
    await press("Schließen");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sendBlock).not.toHaveBeenCalled();
    expect(sendTask).not.toHaveBeenCalled();
    await openNew();
    expect(field("title")!.value).toBe("");
  });

  it("names what cannot be sent at its field", async () => {
    show();
    await openNew();
    await choose("Aufgabe");
    type("minutes", "0");
    await press("Speichern");
    expect(field("title")!.getAttribute("aria-invalid")).toBe("true");
    expect(field("minutes")!.getAttribute("aria-invalid")).toBe("true");
    expect(sendBlock).not.toHaveBeenCalled();
  });
});

describe("saving a task", () => {
  async function filled() {
    show();
    await openNew();
    await choose("Aufgabe");
    type("title", "Steuer");
  }

  it("shows it at once, sends it once, and offers to undo", async () => {
    let answer!: (value: typeof ok) => void;
    sendBlock.mockReturnValue(new Promise((done) => (answer = done)));
    await filled();
    const save = within(dialog()).getByRole("button", { name: "Speichern" });
    fireEvent.click(save);
    fireEvent.click(save);
    await answered();

    expect(sendBlock).toHaveBeenCalledTimes(1);
    expect(sentBlock().input).toMatchObject({
      task: { title: "Steuer", notes: "", projectId: null },
      block: { start: "2026-12-31T15:00", minutes: 60, timeZone: "Europe/Berlin" },
    });
    expect(listed().map((item) => item.textContent)).toEqual(["Steuer"]);
    expect(screen.getAllByRole("button", { name: /Steuer/ }).length).toBeGreaterThan(0);

    await act(async () => answer(ok));
    await answered();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("„Steuer“ als Aufgabe eingeplant")).toBeTruthy();
    vi.mocked(sendUndo).mockResolvedValue({ outcome: { status: "ok", changeId: "u", versions: [] } });
    fireEvent.click(screen.getByRole("button", { name: /Rückgängig/ }));
    await answered();
    expect(vi.mocked(sendUndo).mock.calls[0]![0]).toMatchObject({ changeId: "change-1" });
  });

  it("takes it back on a failure and keeps the input", async () => {
    sendBlock.mockResolvedValue({ outcome: { status: "offline" } });
    await filled();
    await press("Speichern");
    expect(listed()).toEqual([]);
    expect(field("title")!.value).toBe("Steuer");
    expect(within(dialog()).getByRole("alert")).toBeTruthy();
  });

  it("sends the same IDs again after a lost answer", async () => {
    sendBlock.mockResolvedValueOnce({ outcome: { status: "timeout" } });
    sendBlock.mockResolvedValue({
      outcome: { ...ok.outcome, changed: false, changeId: null as unknown as string },
    });
    await filled();
    await press("Speichern");
    await press("Speichern");
    expect(sentBlock(1).input).toEqual(sentBlock(0).input);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says that changes after a lost answer are not saved", async () => {
    sendBlock.mockResolvedValueOnce({ outcome: { status: "timeout" } });
    sendBlock.mockResolvedValue({ outcome: { ...ok.outcome, changed: false } });
    await filled();
    await press("Speichern");
    type("title", "Steuer 2");
    await press("Speichern");
    expect(within(dialog()).getByRole("alert").textContent).toContain("früheren Versuch");
    await press("Speichern");
    expect(sentBlock(2).input.task.id).not.toBe(sentBlock(0).input.task.id);
  });

  it.each(["row", "month"] as const)("without a time from the %s has only a due date", async (from) => {
    let answer!: (value: { outcome: { status: "offline" } }) => void;
    sendTask.mockReturnValue(new Promise((done) => (answer = done)));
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
    await choose("Aufgabe");
    expect(within(dialog()).getByRole<HTMLInputElement>("switch").checked).toBe(true);
    expect(field("startTime")).toBeNull();
    expect(field("minutes")).toBeNull();
    type("title", "Miete");
    await press("Speichern");

    const day = from === "month" ? "2027-01-02" : "2026-12-31";
    expect(sendTask.mock.calls[0]![0]).toMatchObject({
      type: "create",
      input: { title: "Miete", dueDate: day },
    });
    expect(sendBlock).not.toHaveBeenCalled();
    expect(sendChange).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: /Miete/ }).length).toBeGreaterThan(0);
    await act(async () => answer({ outcome: { status: "offline" } }));
    await answered();
    expect(screen.queryByRole("button", { name: /Miete/ })).toBeNull();
    expect(field("title")!.value).toBe("Miete");
  });

  it("opened from the time axis keeps the clicked time", async () => {
    show();
    const axis = screen
      .getByRole("region", { name: "Donnerstag, 31. Dezember, Heute" })
      .querySelector<HTMLElement>("[data-axis]")!;
    axis.getBoundingClientRect = () => ({ top: -500, height: 24 * 52 }) as DOMRect;
    const init = { bubbles: true, clientY: -500 + 10.75 * 52 };
    fireEvent(axis, new MouseEvent("pointerdown", init));
    fireEvent(axis, new MouseEvent("click", init));
    await answered();
    await choose("Aufgabe");
    expect([field("startTime")!.value, field("minutes")!.value]).toEqual(["10:30", "60"]);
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
const eventSaved = {
  outcome: {
    status: "ok" as const,
    item: { id: "e", version: 1 },
    changed: true,
    changeId: "change-2",
    versions: [],
  },
};
const warning = () =>
  within(dialog())
    .queryAllByRole("status")
    .map((element) => element.textContent)
    .join("");

describe("an attempt without an answer", () => {
  async function opened() {
    show();
    await openNew();
    type("title", "Steuer");
  }

  it("of an event is named on the task, which its late answer leaves open", async () => {
    const { request, late } = held();
    vi.mocked(sendChange).mockReturnValue(request as ReturnType<typeof sendChange>);
    await opened();
    await press("Speichern");
    await timeOut();
    expect(warning()).toBe("");

    await choose("Aufgabe");
    expect(warning()).toContain("Der Termin wurde vielleicht schon gespeichert.");
    chooseOption(projectList(), "Home");
    await press("45 Min.");
    await late(eventSaved);
    expect(warning()).toContain("Der Termin wurde gespeichert.");
    expect([field("projectId")!.value, field("minutes")!.value]).toEqual(["Home", "45"]);
    expect(screen.getByRole("button", { name: /Rückgängig/, hidden: true })).toBeTruthy();
  });

  it("of a task is named on the event, which its late answer leaves open", async () => {
    const { request, late } = held();
    sendBlock.mockReturnValue(request);
    await opened();
    await choose("Aufgabe");
    await press("Speichern");
    await timeOut();

    await choose("Termin");
    expect(warning()).toContain("Die Aufgabe wurde vielleicht schon gespeichert.");
    await late(ok);
    expect(warning()).toContain("Die Aufgabe wurde gespeichert.");
    expect(field("title")!.value).toBe("Steuer");
    expect(screen.getByRole("button", { name: /Rückgängig/, hidden: true })).toBeTruthy();
  });

  it("of a task closes the form when its late answer arrives", async () => {
    const { request, late } = held();
    sendBlock.mockReturnValue(request);
    await opened();
    await choose("Aufgabe");
    await press("Speichern");
    await timeOut();
    expect(field("title")!.value).toBe("Steuer");
    await late(ok);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("„Steuer“ als Aufgabe eingeplant")).toBeTruthy();
  });
});

describe("a late answer to a second attempt", () => {
  it("keeps the changed input when the server has the first one", async () => {
    const answers: ((value: unknown) => void)[] = [];
    vi.useFakeTimers({ now, shouldAdvanceTime: true });
    sendBlock.mockImplementation(() => new Promise((done) => answers.push(done)));
    show();
    await openNew();
    await choose("Aufgabe");
    type("title", "Steuer");
    await press("Speichern");
    await timeOut();
    type("title", "Steuer 2");
    await press("Speichern");
    await timeOut();

    await act(async () => answers[1]!({ outcome: { ...ok.outcome, changed: false } }));
    await answered();
    expect(field("title")!.value).toBe("Steuer 2");
    expect(within(dialog()).getByRole("alert").textContent).toContain("früheren Versuch");
  });
});

describe("a late answer to an attempt with former IDs", () => {
  it.each([
    ["new", true],
    ["known", false],
  ])("leaves the newer attempt as it is (%s)", async (_, changed) => {
    const answers: ((value: unknown) => void)[] = [];
    vi.useFakeTimers({ now, shouldAdvanceTime: true });
    sendBlock.mockImplementation(() => new Promise((done) => answers.push(done)));
    show();
    await openNew();
    await choose("Aufgabe");
    type("title", "Steuer");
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
    expect(sentBlock(3).input.task.id).toBe(sentBlock(2).input.task.id);
    // Nothing stays open, which would hold back what comes after.
    await act(async () => answers.forEach((done) => done({ outcome: { status: "offline" } })));
    await answered();
  });
});

describe("a refused task", () => {
  async function refused(outcome: object) {
    sendBlock.mockResolvedValue({ outcome });
    show();
    await openNew();
    await choose("Aufgabe");
    type("title", "Steuer");
    chooseOption(projectList(), "Home");
    await press("Speichern");
    expect(field("title")!.value).toBe("Steuer");
  }

  it("keeps the input when the session has ended", async () => {
    await refused({ status: "signed_out" });
    const alert = within(dialog()).getByRole("alert");
    expect(within(alert).getByRole("link")).toBeTruthy();
  });

  it("names a project that is gone at its field", async () => {
    await refused({ status: "invalid", reason: "project_not_found", fields: ["projectId"] });
    expect(projectList().getAttribute("aria-invalid")).toBe("true");
    expect(field("projectId")!.value).toBe("Home");
  });
});

describe("the length of a task", () => {
  async function times(start: string, end: string) {
    show();
    await openNew();
    type("title", "Steuer");
    type("startTime", start);
    type("endTime", end);
    await choose("Aufgabe");
  }
  async function switchTwice() {
    await choose("Termin");
    await choose("Aufgabe");
  }

  it("goes past midnight", async () => {
    sendBlock.mockResolvedValue(ok);
    await times("23:00", "01:00");
    expect(field("minutes")!.value).toBe("120");
    await press("Speichern");
    expect(sentBlock().input.block).toMatchObject({ start: "2026-12-31T23:00", minutes: 120 });
  });

  it("stays when the start was cleared", async () => {
    await times("16:00", "18:00");
    type("minutes", "90");
    type("startTime", "");
    await switchTwice();
    expect(field("minutes")!.value).toBe("90");
  });

  it("stays when the kept times say no length", async () => {
    await times("23:00", "01:00");
    type("minutes", "90");
    fireEvent.click(within(dialog()).getByRole("switch"));
    await switchTwice();
    fireEvent.click(within(dialog()).getByRole("switch"));
    expect(field("minutes")!.value).toBe("90");
  });
});
