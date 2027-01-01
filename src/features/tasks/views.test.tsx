// @vitest-environment jsdom
// The pages of the inbox and of a project, with what phones have instead.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { renderWithMessages } from "@/test/render";

import { TasksProvider } from "./tasks-provider";
import { inbox, type Snapshot, type TaskView } from "./types";
import { InboxView, ProjectNotFound } from "./views";

const api = vi.hoisted(() => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("./api", () => api);
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/inbox",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

beforeEach(() => {
  api.loadSnapshot.mockResolvedValue({ status: "offline" });
  api.sendChange.mockReturnValue(new Promise(() => {}));
});

const only: TaskView = {
  id: "Milch",
  title: "Milch",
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
};

const snapshot: Snapshot = {
  readAt: 1,
  lists: { [inbox]: { open: [only], completed: [], completedTotal: 0, more: false } },
  meta: { projects: [], tags: [], inboxOpen: 1, timeZone: "Europe/Berlin" },
};

const show = (children: React.ReactNode) =>
  renderWithMessages(
    <ChangesProvider>
      <TasksProvider>{children}</TasksProvider>
    </ChangesProvider>,
  );

const titleButton = (name: string) =>
  screen.getByRole("button", { name: `${name}, Listen öffnen` });

it("names the inbox on the title button of phones, in one heading", () => {
  show(<InboxView snapshot={snapshot} timeZone="Europe/Berlin" now={0} />);

  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(titleButton("Eingang").closest("h1")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Schnell erfassen" })).toBeTruthy();
});

it("keeps the focus when the last task goes and phones hide the button to add", async () => {
  api.sendChange.mockResolvedValue({
    outcome: { status: "ok", item: only, changed: true, changeId: "c", versions: [] },
    snapshot: { ...snapshot, readAt: 2, lists: { [inbox]: { ...snapshot.lists[inbox]!, open: [] } } },
  });
  show(<InboxView snapshot={snapshot} timeZone="Europe/Berlin" now={0} />);
  // As `display: none` does, which jsdom does not know.
  screen.getByRole("button", { name: "Neue Aufgabe" }).focus = () => {};
  fireEvent.click(screen.getByRole("button", { name: "Milch" }));
  fireEvent.click(screen.getByRole("button", { name: "In den Papierkorb" }));

  await waitFor(() => expect(document.activeElement).toBe(titleButton("Eingang")));
});

it("has the title button also for a project that is not there", () => {
  show(<ProjectNotFound />);

  expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Aufgaben");
  expect(titleButton("Aufgaben")).toBeTruthy();
});
