// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useEffect } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { sendUndo } from "@/components/changes/api";
import { ChangesProvider, useChanges } from "@/components/changes/changes-provider";
import de from "@/messages/de.json";

import { loadSnapshot, sendChange } from "./api";
import { TasksProvider, useTasks, useTaskState } from "./tasks-provider";
import type { Snapshot, TaskView } from "./types";

const page = vi.hoisted(() => ({ path: "/tasks" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));
vi.mock("./api", () => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("@/components/changes/api", () => ({ sendUndo: vi.fn() }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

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

  const task: TaskView = {
    id: "t1",
    title: "Demo",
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
    createdAt: "2027-01-01T00:00:00Z",
    version: 1,
  };
  const withTask: Snapshot = {
    ...snapshot(3, 1),
    lists: { inbox: { open: [task], completed: [], completedTotal: 0 } },
  };

  it("shows a completion at once, and takes it back visibly if it fails", async () => {
    let fail = () => {};
    vi.mocked(sendChange).mockReset().mockReturnValue(
      new Promise((resolve) => {
        fail = () => resolve({ outcome: { status: "offline" } });
      }),
    );
    vi.mocked(loadSnapshot).mockResolvedValue(withTask);
    let open: string[] = [];
    function Inbox() {
      const list = useTaskState(withTask, "inbox").lists.inbox;
      useEffect(() => {
        open = list?.open.map(({ title }) => title) ?? [];
      });
      return null;
    }
    render(tree(<Inbox />));

    await act(async () => tasks.toggle(task));
    expect(open).toEqual([]);

    await act(async () => fail());
    expect(open).toEqual(["Demo"]);
    expect(screen.getByText(/„Demo“ wurde vielleicht nicht gespeichert/)).not.toBeNull();
  });

  it("does not overwrite a change from elsewhere without being asked to", async () => {
    const current = { ...task, title: "Von dort", notes: "Notiz von dort", version: 2 };
    vi.mocked(sendChange)
      .mockReset()
      .mockResolvedValue({ outcome: { status: "conflict", current } });
    render(tree());
    await act(async () => tasks.openTask(task));
    fireEvent.change(screen.getByDisplayValue("Demo"), { target: { value: "Meine" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    });
    const conflict = screen.getByRole("group", { name: "Diese Aufgabe wurde woanders geändert" });
    expect(conflict.textContent).toContain("Von dort");
    expect(screen.queryByRole("button", { name: "Speichern" })).toBeNull();
    expect(sendChange).toHaveBeenCalledOnce();

    await act(async () => {
      fireEvent.click(within(conflict).getByRole("button", { name: "Meine trotzdem speichern" }));
    });
    expect(sendChange).toHaveBeenCalledTimes(2);
    const sent = vi.mocked(sendChange).mock.calls[1]![0];
    expect(sent).toMatchObject({ type: "update", id: "t1" });
    // Only what was changed here: the notes from elsewhere stay.
    expect("input" in sent && sent.input).toStrictEqual({ title: "Meine", expectedVersion: 2 });
  });

  const project = {
    id: "p1",
    name: "Garten",
    color: "#64748b",
    position: 1,
    archived: false,
    version: 3,
    openCount: 1,
    taskCount: 2,
  };
  const withProject: Snapshot = {
    ...snapshot(4, 1),
    meta: { ...snapshot(4, 1).meta, projects: [project] },
  };
  async function openProjectDialog() {
    function Projects() {
      useTaskState(withProject, "inbox");
      return null;
    }
    render(tree(<Projects />));
    await act(async () => tasks.openProject(project.id));
    return screen.getByRole("dialog");
  }

  it("asks before it moves a project to the trash, and says how many tasks go along", async () => {
    // Answered, or it would hold back the changes of the tests after this one.
    vi.mocked(sendChange)
      .mockReset()
      .mockResolvedValue({ outcome: { status: "offline" } });
    const dialog = await openProjectDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "In den Papierkorb" }));
    const question = within(dialog).getByRole("group", { name: /in den Papierkorb legen/ });
    expect(question.textContent).toContain("Garten");
    expect(question.textContent).toContain("2 Aufgaben");
    expect(sendChange).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(question).getByRole("button", { name: "In den Papierkorb" }));
    });
    expect(sendChange).toHaveBeenCalledOnce();
    expect(vi.mocked(sendChange).mock.calls[0]![0]).toStrictEqual({
      type: "project-trash",
      id: "p1",
      input: { expectedVersion: 3 },
    });
  });

  it("does not overwrite a project renamed elsewhere without a choice", async () => {
    const current = { ...project, name: "Von dort", version: 4 };
    vi.mocked(sendChange)
      .mockReset()
      .mockResolvedValue({ outcome: { status: "conflict", current } });
    const dialog = await openProjectDialog();
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Meine" } });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    });
    // Theirs in the message, mine still in the field.
    expect(within(dialog).getByRole("alert").textContent).toContain("Von dort");
    expect(name).toHaveProperty("value", "Meine");
    expect(within(dialog).queryByRole("button", { name: "Speichern" })).toBeNull();
    expect(sendChange).toHaveBeenCalledOnce();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Meine trotzdem speichern" }));
    });
    expect(sendChange).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sendChange).mock.calls[1]![0]).toStrictEqual({
      type: "project-update",
      id: "p1",
      input: { name: "Meine", expectedVersion: 4 },
    });
  });
});
