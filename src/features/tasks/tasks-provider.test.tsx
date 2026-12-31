// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useEffect } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { sendUndo } from "@/components/changes/api";
import { ChangesProvider, useChanges } from "@/components/changes/changes-provider";
import { DOUBLE_CLICK } from "@/components/ui/double-click";
import de from "@/messages/de.json";

import { loadSnapshot, sendChange } from "./api";
import { TasksProvider, useTasks, useTaskState } from "./tasks-provider";
import type { Snapshot, TaskView } from "./types";

const page = vi.hoisted(() => ({ path: "/tasks" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));
vi.mock("./api", () => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

beforeAll(() => {
  Element.prototype.checkVisibility = () => true;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});
/** Lets the time pass in which the X of a dialog still asks. */
function settle() {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + DOUBLE_CLICK + 1 });
}

let tasks: ReturnType<typeof useTasks>;
function Grab() {
  const value = useTasks();
  useEffect(() => {
    tasks = value;
  });
  return null;
}

const snapshot = (readAt: number, inboxOpen: number): Snapshot => ({
  readAt,
  meta: { projects: [], tags: [], inboxOpen, timeZone: "Europe/Berlin" },
  lists: {},
});
const rendered = snapshot(1, 1);

let changes: ReturnType<typeof useChanges>;
let inboxOpen: number;
function Shown() {
  const value = useChanges();
  const state = useTaskState(rendered, "inbox");
  useEffect(() => {
    changes = value;
    inboxOpen = state.meta.inboxOpen;
  });
  return null;
}

const tree = (children?: React.ReactNode) => (
  <NextIntlClientProvider locale="de" messages={de} timeZone="Europe/Berlin">
    <ChangesProvider>
      <TasksProvider>
        <Grab />
        {children}
      </TasksProvider>
    </ChangesProvider>
  </NextIntlClientProvider>
);

describe("TasksProvider", () => {
  it("keeps unsaved input over an ended session, and shows none of it at the login", async () => {
    const view = render(tree());
    await act(async () => tasks.openNew(null, { title: "Demo" }));
    expect(screen.getByDisplayValue("Demo")).not.toBeNull();

    page.path = "/login";
    view.rerender(tree());
    expect(screen.queryByDisplayValue("Demo")).toBeNull();

    page.path = "/tasks";
    view.rerender(tree());
    expect(screen.getByDisplayValue("Demo")).not.toBeNull();
  });

  it("asks an undo for its lists and shows the tasks of the answer", async () => {
    vi.mocked(sendUndo).mockResolvedValue({
      outcome: { status: "ok", changeId: "undo", versions: [] },
      parts: { tasks: snapshot(2, 7) },
    });
    render(tree(<Shown />));
    expect(inboxOpen).toBe(1);

    await act(async () => changes.history.undo("change", "Demo"));

    expect(vi.mocked(sendUndo).mock.calls[0]![2]).toEqual({ lists: ["inbox"] });
    expect(inboxOpen).toBe(7);
  });

  const dialog = () => screen.getByRole("dialog");
  const field = (label: string) => within(dialog()).getByLabelText<HTMLInputElement>(label);
  const type = (label: string, value: string) =>
    fireEvent.change(field(label), { target: { value } });
  const press = (name: string) =>
    act(async () => void fireEvent.click(within(dialog()).getByRole("button", { name })));
  /** The X, some time after the dialog opened. */
  const x = () => {
    settle();
    return press("Schließen");
  };
  const escape = () => act(async () => void fireEvent.keyDown(dialog(), { key: "Escape" }));
  const question = () => screen.queryByText("Deine Eingaben verwerfen?");
  /** Whether a reload would warn. */
  const unsaved = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it.each([
    ["a task", () => tasks.openNew(), "Titel"],
    ["a project", () => tasks.openProject(null), "Name"],
    ["a tag", () => tasks.openTag(""), "Name"],
    ["quick add", () => tasks.openQuickAdd(null), "Neue Aufgabe in einem Satz"],
  ])("closes the dialog of %s with the X at once, while Escape asks", async (_, open, label) => {
    vi.mocked(loadSnapshot).mockResolvedValue({ status: "offline" });
    render(tree());
    const opened = () => act(async () => open());

    await opened();
    type(label, "Demo");
    await x();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(unsaved()).toBe(false);

    await opened();
    expect(field(label).value).toBe("");
    type(label, "Demo");
    await escape();
    expect(question()).not.toBeNull();
    await x();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(unsaved()).toBe(false);
    expect(sendChange).not.toHaveBeenCalled();
  });

  it("closes a task with a half filled date with the X", async () => {
    render(tree());
    await act(async () => tasks.openNew(null, { dueDate: "2026-12-31" }));
    const date = field("Fällig am");
    act(() => date.focus());
    Object.defineProperty(date, "validity", { value: { badInput: true } });
    type("Fällig am", "");
    await x();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(unsaved()).toBe(false);
  });

  const saved: TaskView = {
    id: "task-1",
    title: "Demo",
    notes: "Notiz",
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
    createdAt: "2026-12-31T10:00:00.000Z",
    version: 1,
  };
  const subtaskField = "Neue Unteraufgabe von „Demo“";
  /** With the list that has the task, which its subtask field needs. */
  async function open() {
    vi.mocked(loadSnapshot).mockResolvedValue({ status: "offline" });
    await act(async () => {
      const inbox = { open: [saved], completed: [], completedTotal: 0 };
      tasks.receive({ ...snapshot(1, 1), lists: { inbox } });
      tasks.openTask(saved);
    });
  }
  const sent = () => vi.mocked(sendChange).mock.calls.map(([request]) => request.type);
  const ok = (version: number) => ({
    outcome: {
      status: "ok" as const,
      item: { ...saved, version },
      changed: true,
      changeId: "change-1",
      versions: [],
    },
    snapshot: snapshot(version, 1),
  });

  it.each([
    ["the X", x],
    [
      "Escape and Discard",
      async () => {
        await escape();
        await press("Verwerfen");
      },
    ],
  ])("drops all that was typed into a task with %s", async (_, discard) => {
    vi.mocked(sendChange).mockResolvedValue(ok(2));
    render(tree());
    await open();
    type("Titel", "Meins");
    type("Notizen", "Anders");
    type(subtaskField, "Teil");
    await discard();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(unsaved()).toBe(false);

    await open();
    expect([field("Titel").value, field("Notizen").value, field(subtaskField).value]).toEqual([
      "Demo",
      "Notiz",
      "",
    ]);
    type("Titel", "Neu");
    await press("Speichern");
    expect(sent()).toEqual(["update"]);
  });

  it("keeps a subtask that could not be added when the X drops the rest", async () => {
    vi.mocked(sendChange).mockResolvedValue({ outcome: { status: "server_error" } });
    render(tree());
    await open();
    type(subtaskField, "Teil");
    await act(async () => tasks.subtasks.submit(saved));
    type(subtaskField, "Noch eins");
    await x();

    expect(tasks.subtasks.adds[saved.id]!.text).toBe("");
    expect(tasks.subtasks.adds[saved.id]!.failed.map(({ title }) => title)).toEqual(["Teil"]);
    expect(unsaved()).toBe(true);
  });

  it("brings a task back if a save fails that the X did not wait for", async () => {
    const answers: (() => void)[] = [];
    vi.mocked(sendChange).mockImplementation(
      () =>
        new Promise((resolve) =>
          answers.push(() => resolve({ outcome: { status: "server_error" } })),
        ),
    );
    render(tree());
    await open();
    type("Titel", "Meins");
    type(subtaskField, "Teil");
    await press("Speichern");
    await x();
    expect(screen.queryByRole("dialog")).toBeNull();

    // The subtask, which the save has sent before the task.
    await act(async () => answers.shift()!());
    await act(async () => answers.shift()!());
    expect(sent()).toEqual(["create", "update"]);
    expect(field("Titel").value).toBe("Meins");
    expect(tasks.subtasks.adds[saved.id]!.failed.map(({ title }) => title)).toEqual(["Teil"]);
  });

  it("keeps the next waiting dialog on a double press of the X", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    render(tree());
    await act(async () => tasks.openNew(null, { title: "Zweite" }));
    await act(async () => tasks.openNew(null, { title: "Erste" }));
    expect(field("Titel").value).toBe("Erste");

    await x();
    expect(field("Titel").value).toBe("Zweite");
    await press("Schließen");
    expect(field("Titel").value).toBe("Zweite");
    expect(question()).not.toBeNull();
  });
});
