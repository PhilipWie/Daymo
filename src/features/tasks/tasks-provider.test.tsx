// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useEffect } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { sendUndo } from "@/components/changes/api";
import { ChangesProvider, useChanges } from "@/components/changes/changes-provider";
import de from "@/messages/de.json";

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
});
