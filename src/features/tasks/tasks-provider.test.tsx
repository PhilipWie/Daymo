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
import type { Snapshot } from "./types";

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

  const dialog = () => screen.getByRole("dialog");
  const field = (label: string) => within(dialog()).getByLabelText<HTMLInputElement>(label);
  const type = (label: string, value: string) =>
    fireEvent.change(field(label), { target: { value } });
  const x = () =>
    act(async () => void fireEvent.click(within(dialog()).getByRole("button", { name: "Schließen" })));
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
});
