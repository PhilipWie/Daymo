// @vitest-environment jsdom
// Deleting for good asks first, with the providers of the app and a mocked server.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import { renderWithMessages } from "@/test/render";

import { TrashList } from "./trash-list";
import { TrashProvider } from "./trash-provider";
import type { TrashEntryView, TrashSnapshot } from "./types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/trash",
}));
const { sendTrash, loadTrash } = vi.hoisted(() => ({ sendTrash: vi.fn(), loadTrash: vi.fn() }));
vi.mock("./api", () => ({ sendTrashChange: sendTrash, loadTrash }));
vi.mock("@/features/tasks/api", () => ({
  loadSnapshot: vi.fn(async () => ({ status: "offline" })),
  sendChange: vi.fn(),
}));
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

const entry: TrashEntryView = {
  kind: "task",
  id: "t1",
  title: "Demo",
  version: 2,
  mark: "mark-of-entry",
  deletedAt: "2030-03-04T09:00:00.000Z",
  deletedLabel: "4. März 2030",
  whenLabel: null,
  repeats: false,
  withdrawn: false,
  tasks: 0,
  alsoDeleted: 0,
  projectId: null,
  projectName: null,
  projectColor: null,
  parentId: null,
  parentTitle: null,
};
const snapshot: TrashSnapshot = {
  readAt: 1,
  pages: 1,
  entries: [entry],
  hasMore: false,
  total: { projects: 0, tasks: 1, events: 0 },
  mark: "mark-of-all",
  all: [{ kind: "task", id: "t1", mark: "mark-of-entry", tasks: 0, alsoDeleted: 0 }],
};

describe("deleting for good", () => {
  it.each([
    ["Endgültig löschen: Demo", { type: "delete", kind: "task", id: "t1", mark: "mark-of-entry" }],
    ["Papierkorb leeren", { type: "empty", mark: "mark-of-all" }],
  ])("sends nothing before the dialog of %s is confirmed", async (name, sent) => {
    sendTrash.mockReset().mockResolvedValue({ outcome: { status: "deleted" } });
    loadTrash.mockResolvedValue(snapshot);
    renderWithMessages(
      <ChangesProvider>
        <TasksProvider>
          <TrashProvider>
            <TrashList snapshot={snapshot} />
          </TrashProvider>
        </TasksProvider>
      </ChangesProvider>,
    );
    await act(async () => {});
    const ask = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
      });
      return within(screen.getByRole("dialog"));
    };

    const first = await ask();
    await act(async () => {
      fireEvent.click(first.getByRole("button", { name: "Abbrechen" }));
    });
    expect(sendTrash).not.toHaveBeenCalled();

    const second = await ask();
    expect(sendTrash).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(second.getByRole("button", { name: "Endgültig löschen" }));
    });
    expect(sendTrash).toHaveBeenCalledOnce();
    expect(sendTrash.mock.calls[0]![0]).toEqual(sent);
  });
});
