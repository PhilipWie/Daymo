// @vitest-environment jsdom
// The tasks page with its inline quick add, as the provider drives them.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { QuickAddButton } from "@/features/quick-add/quick-add-button";
import { renderWithMessages } from "@/test/render";

import { AllTasksView } from "./all-tasks";
import { TasksProvider, useTasks } from "./tasks-provider";
import { all, inbox, maxLists, type ProjectView, type Snapshot, type TaskView } from "./types";

const api = vi.hoisted(() => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("./api", () => api);
// Without the queue of the app, so that an unanswered change of one test does
// not hold back the next one.
vi.mock("@/lib/changes/send-queue", async (original) => ({
  ...(await original<object>()),
  sharedQueue: (attempt: () => Promise<unknown>) => attempt(),
}));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    window.addEventListener("popstate", listener);
    window.addEventListener("test:push", listener);
    return () => {
      window.removeEventListener("popstate", listener);
      window.removeEventListener("test:push", listener);
    };
  };
  const useSearch = () => useSyncExternalStore(subscribe, () => window.location.search);
  return {
    usePathname: () => window.location.pathname,
    useSearchParams: () => new URLSearchParams(useSearch()),
    useParams: () => ({}),
  };
});

const now = Date.parse("2030-05-10T10:00:00Z");

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  // As Next.js does, which follows the history of the browser.
  const push = window.history.pushState.bind(window.history);
  window.history.pushState = (...args) => {
    push(...args);
    // Not as "popstate", which would close the dialogs that push an entry.
    window.dispatchEvent(new Event("test:push"));
  };
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  window.history.replaceState(null, "", "/tasks");
  vi.resetAllMocks();
  api.loadSnapshot.mockResolvedValue({ status: "offline" });
  api.sendChange.mockReturnValue(new Promise(() => {}));
});
afterEach(async () => {
  vi.useRealTimers();
  // A closed dialog steps back in the history, which would reach the next test.
  await act(() => new Promise<void>((done) => setTimeout(done, 20)));
});

const garden: ProjectView = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Garten",
  color: "#3f7d4a",
  position: 1,
  archived: false,
  version: 1,
  openCount: 1,
  taskCount: 1,
};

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

const today = task("Heute fällig", { dueDate: "2030-05-10", projectId: garden.id });
const someday = task("Irgendwann");

const snapshot = (open: TaskView[], readAt = 1, more = false): Snapshot => ({
  readAt,
  lists: { [all]: { open, completed: [], completedTotal: 0, more } },
  meta: { projects: [garden], tags: [], inboxOpen: 1, timeZone: "Europe/Berlin" },
});

let tasks: ReturnType<typeof useTasks>;
let leave: (gone: boolean) => void;

function Page({ shown }: { shown: Snapshot }) {
  const current = useTasks();
  const [gone, setGone] = useState(false);
  useEffect(() => {
    tasks = current;
    leave = setGone;
  }, [current]);
  return (
    <>
      <QuickAddButton />
      {!gone && <AllTasksView snapshot={shown} timeZone="Europe/Berlin" now={now} />}
    </>
  );
}

const show = (shown = snapshot([today, someday])) =>
  renderWithMessages(
    <ChangesProvider>
      <TasksProvider>
        <Page shown={shown} />
      </TasksProvider>
    </ChangesProvider>,
  );

// jsdom applies no media queries, so the lists of both sizes are there.
const part = (name: "desktop" | "phone") =>
  within(document.querySelector<HTMLElement>(`[data-${name}]`)!);
const wide = () => part("desktop");
const phone = () => part("phone");
const headings = () => wide().queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const open = (title: string) => wide().getByRole("button", { name: title });
const row = (title: string) => open(title).closest("li")!;
const check = (title: string) => wide().getByRole("checkbox", { name: `Erledigt: ${title}` });
const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Neue Aufgabe" });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const submit = () => fireEvent.submit(field().closest("form")!);
/** Adds from the inline field, once the parser is there. */
async function add(text: string) {
  act(() => field().focus());
  type(text);
  await screen.findByRole("region", { name: "So wird gespeichert" });
  submit();
}

describe("the groups", () => {
  it("name the project or Inbox of each row, and leave out empty ones", () => {
    show();
    expect(headings()).toEqual(["Heute", "Ohne Datum"]);
    expect(within(row("Heute fällig")).getByText("Garten")).toBeTruthy();
    expect(within(row("Irgendwann")).getByText("Eingang")).toBeTruthy();
  });

  it("are filtered by the address, which back restores", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Ohne Datum" }));
    expect(window.location.search).toBe("?show=none");
    expect(headings()).toEqual(["Ohne Datum"]);

    act(() => window.history.back());
    await waitFor(() => expect(headings()).toEqual(["Heute", "Ohne Datum"]));
  });

  it("lose the tasks of a project at once when it is archived", () => {
    show();
    act(() => tasks.archive(garden.id, true));
    expect(wide().queryByRole("button", { name: "Heute fällig" })).toBeNull();
    expect(wide().getByRole("button", { name: "Irgendwann" })).toBeTruthy();
  });

  it("claim nothing about tasks that are left out", () => {
    window.history.replaceState(null, "", "/tasks?show=none");
    show(snapshot([today], 1, true));
    expect(screen.queryByText("Hier ist gerade nichts offen.")).toBeNull();
    expect(wide().getByText(/Nur die ersten 1 offenen/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Alle" }));
    expect(wide().getByText("mindestens 1 offen")).toBeTruthy();
  });
});

describe("the focus", () => {
  it("goes to the next task after the last one of a group", () => {
    show();
    act(() => check("Heute fällig").focus());
    fireEvent.click(check("Heute fällig"));
    expect(document.activeElement).toBe(check("Irgendwann"));
  });

  it("goes to the chosen filter when nothing else is left", async () => {
    api.sendChange.mockResolvedValue({
      outcome: { status: "ok", item: today, changed: true, changeId: "c", versions: [] },
      snapshot: snapshot([], 2),
    });
    window.history.replaceState(null, "", "/tasks?show=today");
    show(snapshot([today]));
    fireEvent.click(wide().getByRole("button", { name: "Heute fällig" }));
    fireEvent.click(screen.getByRole("button", { name: "In den Papierkorb" }));

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Heute" })),
    );
  });

  it("goes to the chosen filter when a subtask takes its task out of sight", () => {
    window.history.replaceState(null, "", "/tasks?show=today");
    const later = task("Später", {
      status: "completed",
      dueDate: "2030-06-01",
      subtasks: [task("Teil", { status: "completed" })],
    });
    const shown = snapshot([]);
    shown.lists[all] = { open: [], completed: [later], completedTotal: 1 };
    show(shown);

    act(() => check("Teil").focus());
    fireEvent.click(check("Teil"));

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Heute" }));
  });

  it("follows a task to the group of its new date", async () => {
    const moved = { ...today, dueDate: "2030-06-01", version: 2 };
    api.sendChange.mockResolvedValue({
      outcome: { status: "ok", item: moved, changed: true, changeId: "c", versions: [] },
      snapshot: snapshot([moved, someday], 2),
    });
    show();
    fireEvent.click(wide().getByRole("button", { name: "Heute fällig" }));
    fireEvent.change(screen.getByLabelText("Fällig am"), { target: { value: "2030-06-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));

    await waitFor(() => expect(headings()).toEqual(["Demnächst", "Ohne Datum"]));
    await waitFor(() =>
      expect(document.activeElement).toBe(wide().getByRole("button", { name: "Heute fällig" })),
    );
  });
});

describe("the lines of a phone", () => {
  const end = (title: string) =>
    phone().getByRole("button", { name: new RegExp(`^${title}`) }).textContent!.slice(title.length);

  it("say the time of today, the date otherwise, and nothing without one", () => {
    const shown = [
      task("Alt", { dueDate: "2030-05-09", dueTime: "09:00" }),
      task("Lange her", { dueDate: "2029-12-01" }),
      task("Früh", { dueDate: "2030-05-10", dueTime: "08:00" }),
      task("Spät", { dueDate: "2030-05-10", dueTime: "18:00" }),
      today,
      task("Bald", { dueDate: "2030-06-01" }),
      someday,
    ];
    show(snapshot(shown));

    expect(end("Alt")).toBe(", Überfällig:  Gestern");
    expect(end("Lange her")).toBe(", Überfällig:  1. Dez. 2029");
    expect(end("Früh")).toBe(", Überfällig:  08:00");
    expect(end("Spät")).toBe(" 18:00");
    expect(end("Heute fällig")).toBe("");
    expect(end("Bald")).toBe(" 1. Juni");
    expect(end("Irgendwann")).toBe("");
    expect(phone().getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Heute",
      "Demnächst",
      "Ohne Datum",
    ]);
    expect(phone().getByRole("checkbox", { name: /Heute fällig.*Garten/ })).toBeTruthy();
    expect(phone().queryByRole("button", { name: /Fokus/ })).toBeNull();
  });

  it("are one line also for a completed task, and open the dialog", () => {
    const shown = snapshot([someday]);
    shown.lists[all]!.completed = [
      task("Fertig", { status: "completed", dueDate: "2030-05-01" }),
    ];
    shown.lists[all]!.completedTotal = 1;
    show(shown);

    expect(end("Fertig")).toBe("");
    fireEvent.click(phone().getByRole("button", { name: "Irgendwann" }));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Titel" }).value).toBe(
      "Irgendwann",
    );
  });

  it("pass the focus on, to the completed tasks after the last one", () => {
    show(snapshot([someday]));
    const box = () => phone().getByRole("checkbox", { name: "Erledigt: Irgendwann" });
    act(() => box().focus());
    fireEvent.click(box());

    // Its completed line is folded away.
    expect(document.activeElement).toBe(phone().getByText("Erledigt (1)"));
  });
});

it("asks for all tasks once they are loaded, with at most as many lists as allowed", () => {
  show();
  const lists = tasks.lists([inbox, "a", "b", "c", "d", "e"]);
  expect(lists).toContain(all);
  expect(lists).toHaveLength(maxLists);
});

describe("the inline quick add", () => {
  it("keeps its text while the page is left, and starts again after a discard", () => {
    show();
    type("Milch");
    act(() => leave(true));
    act(() => leave(false));
    expect(field().value).toBe("Milch");

    act(() => tasks.inlineQuickAdd.onDiscard());
    expect(field().value).toBe("");
    type("Brot");
    expect(field().value).toBe("Brot");
  });

  it("gets the key N, and the dialog does while it is hidden", () => {
    show();
    fireEvent.keyDown(document.body, { key: "n" });
    expect(document.activeElement).toBe(field());
    expect(document.querySelector("dialog[open]")).toBeNull();

    act(() => field().blur());
    field().checkVisibility = () => false;
    fireEvent.keyDown(document.body, { key: "n" });
    expect(document.querySelector("dialog[open]")).not.toBeNull();
  });

  it("forgets the error of an empty field on typing and on leaving it", async () => {
    show();
    const error = () => screen.queryByText("Gib einen Titel ein.");
    await add("Milch");
    act(() => field().focus());
    submit();
    await waitFor(() => expect(error()).not.toBeNull());
    type("a");
    type("");
    expect(error()).toBeNull();
    submit();
    expect(error()).not.toBeNull();
    act(() => field().blur());
    expect(error()).toBeNull();
  });

  it("keeps a failed save behind its notice while the field is in use", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "offline" } });
    show();
    await add("Milch");

    const button = await screen.findByRole("button", { name: "Ansehen" });
    expect(screen.getByText("Eine Aufgabe wurde nicht gespeichert.")).toBeTruthy();
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement).toBe(field());

    fireEvent.click(button);
    expect(screen.getByDisplayValue("Milch")).toBeTruthy();
    expect(document.querySelector("dialog[open]")).not.toBeNull();
  });

  it("shows the failed save once the page with the field is left", async () => {
    api.sendChange.mockResolvedValue({ outcome: { status: "offline" } });
    show();
    await add("Milch");
    await screen.findByRole("button", { name: "Ansehen" });

    act(() => leave(true));
    expect(document.querySelector("dialog[open]")).not.toBeNull();
  });

  it("says with a link that a task was created after the page was left", async () => {
    let answer: (value: unknown) => void = () => {};
    api.sendChange.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    await add("Milch");
    act(() => leave(true));
    await act(async () =>
      answer({
        outcome: {
          status: "ok",
          item: task("Milch"),
          changed: true,
          changeId: "c",
          versions: [],
        },
        snapshot: snapshot([today], 2),
      }),
    );

    expect(screen.getByRole("link", { name: "Liste ansehen" })).toBeTruthy();
    act(() => leave(false));
    expect(field().closest("form")!.textContent).not.toContain("angelegt");
  });
});
