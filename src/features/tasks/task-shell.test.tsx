// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { ListsTitle } from "@/components/shell/lists-title";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { renderWithMessages } from "@/test/render";

import { TaskShell } from "./task-shell";
import { TasksProvider, useTasks } from "./tasks-provider";
import type { ProjectView, Snapshot } from "./types";

const api = vi.hoisted(() => ({ sendChange: vi.fn(), loadSnapshot: vi.fn() }));
vi.mock("./api", () => api);
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
// Shows how a link would change the history, without a router.
vi.mock("next/link", () => ({
  default: ({ replace, ...props }: { replace?: boolean } & React.ComponentProps<"a">) => (
    <a data-replace={replace} {...props} />
  ),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  Element.prototype.scrollIntoView = () => {};
});

const garden: ProjectView = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Garten",
  color: "#64748b",
  position: 1,
  archived: false,
  version: 1,
  openCount: 2,
  taskCount: 2,
};

const tagId = (index: number) =>
  `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`;

const snapshot = (readAt: number, inboxOpen: number, tags = 0): Snapshot => ({
  readAt,
  lists: {},
  meta: {
    projects: [garden],
    tags: Array.from({ length: tags }, (_, index) => ({
      id: tagId(index),
      name: `tag${index}`,
      version: 1,
      taskCount: 1,
    })),
    inboxOpen,
    timeZone: "Europe/Berlin",
  },
});

let tasks: ReturnType<typeof useTasks>;
function Probe() {
  const current = useTasks();
  useEffect(() => {
    tasks = current;
  });
  return null;
}

const page = (shown: Snapshot) => (
  <ChangesProvider>
    <TasksProvider>
      <TaskShell snapshot={shown}>
        <Probe />
        <h1>
          <ListsTitle name="Seite" />
        </h1>
        <HeaderQuickAdd />
      </TaskShell>
    </TasksProvider>
  </ChangesProvider>
);

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.clearAllMocks();
  api.loadSnapshot.mockResolvedValue({ status: "offline" });
});

const title = () => screen.getByRole("button", { name: "Seite, Listen öffnen" });
const sheet = () => document.querySelector("dialog[open] nav")?.closest("dialog") ?? null;
const openLists = () => fireEvent.click(title());
const lists = () => within(sheet()!);
const link = (name: RegExp) => lists().getByRole("link", { name }).textContent;

it("shows the counts as they are now, also on a page without tasks", () => {
  const { rerender } = renderWithMessages(page(snapshot(1, 3)));
  openLists();
  expect(link(/^Alle Aufgaben/)).toContain("5 offene Aufgaben");
  expect(link(/^Eingang/)).toContain("3 offene Aufgaben");
  expect(link(/^Garten/)).toContain("2 offene Aufgaben");

  // The answer to a change, such as quick add or an undo.
  act(() => tasks.receive(snapshot(3, 1)));
  expect(link(/^Alle Aufgaben/)).toContain("3 offene Aufgaben");

  // The layout was rendered earlier and arrives late.
  rerender(page(snapshot(2, 9)));
  expect(link(/^Alle Aufgaben/)).toContain("3 offene Aufgaben");
});

it("counts no tasks of archived projects, as the list of all tasks leaves them out", () => {
  const shown = snapshot(1, 3);
  shown.meta.projects = [garden, { ...garden, id: tagId(99), name: "Keller", archived: true }];
  renderWithMessages(page(shown));
  openLists();

  expect(link(/^Alle Aufgaben/)).toContain("5 offene Aufgaben");
});

it("leads from a tag to the search, and to all tags if there are many", () => {
  const { rerender } = renderWithMessages(page(snapshot(1, 0, 12)));
  openLists();
  const tag = lists().getByRole("link", { name: "#tag3" });
  expect(tag.getAttribute("href")).toMatch(/^\/tasks\/search\?/);
  expect(tag.getAttribute("href")).toContain(tagId(3));
  expect(lists().queryByRole("link", { name: /^Alle \d+ Tags/ })).toBeNull();

  rerender(page(snapshot(2, 0, 13)));
  expect(lists().getByRole("link", { name: "Alle 13 Tags" })).toBeTruthy();
  expect(lists().queryByRole("link", { name: "#tag12" })).toBeNull();
});

it("closes the menu of the lists for the page on screen, and one dialog per press of back", async () => {
  window.history.replaceState(null, "", "/settings");
  renderWithMessages(page(snapshot(1, 0)));
  const button = title();
  expect(button.getAttribute("aria-haspopup")).toBe("dialog");
  const open = () => document.querySelectorAll("dialog[open]").length;

  fireEvent.click(button);
  const links = within(sheet()!);
  expect(
    links
      .getAllByRole("link")
      .slice(0, 3)
      .map((entry) => entry.getAttribute("href")),
  ).toEqual(["/tasks", "/tasks/search", "/tasks/inbox"]);
  // A link to another page takes the place of the entry of the sheet.
  expect(links.getByRole("link", { name: /^Eingang/ }).getAttribute("data-replace")).toBe("true");
  fireEvent.click(links.getByRole("link", { name: "Einstellungen" }));
  await waitFor(() => expect(sheet()).toBeNull());
  expect(window.location.pathname).toBe("/settings");

  expect(document.activeElement).toBe(button);

  await act(() => new Promise((done) => setTimeout(done, 50)));
  fireEvent.click(button);
  fireEvent.click(within(sheet()!).getByRole("button", { name: "Neues Projekt" }));
  await waitFor(() => expect(open()).toBe(2));
  act(() => window.history.back());
  await waitFor(() => expect(open()).toBe(1));
  expect(sheet()).not.toBeNull();
  act(() => window.history.back());
  await waitFor(() => expect(open()).toBe(0));
});

it("has trash and history only behind More, and marks it there", () => {
  window.history.replaceState(null, "", "/history");
  renderWithMessages(page(snapshot(1, 0)));

  const logo = screen.getByRole("link", { name: "Daymo, zu Heute" });
  expect(logo.getAttribute("href")).toBe("/");
  expect(screen.queryByRole("link", { name: /Papierkorb|Verlauf/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Mehr" }).getAttribute("aria-current")).toBe("true");
  openLists();
  const settings = lists().getByRole("link", { name: "Einstellungen" });
  expect(settings.getAttribute("aria-current")).toBe("true");
});

it.each([
  ["/settings", undefined],
  [`/tasks/projects/${garden.id}`, "Garten"],
])("opens quick add from the header and by its key on %s", (path, project) => {
  window.history.replaceState(null, "", path);
  renderWithMessages(page(snapshot(1, 0)));
  const dialog = () => document.querySelector<HTMLElement>("dialog[open]");
  const button = screen.getByRole("button", { name: "Schnell erfassen" });
  expect(button.getAttribute("title")).toBe("Schnell erfassen (Taste N)");

  for (const open of [() => fireEvent.click(button), () => fireEvent.keyDown(window, { key: "n" })]) {
    open();
    expect(!!within(dialog()!).queryByText(/Garten/)).toBe(!!project);
    fireEvent.click(within(dialog()!).getByRole("button", { name: "Schließen" }));
    expect(dialog()).toBeNull();
  }
});
