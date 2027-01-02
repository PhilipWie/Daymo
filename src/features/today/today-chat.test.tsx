// @vitest-environment jsdom
// The chat on Today with the providers of the app, a mocked server and a fake
// stream.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider, useChanges } from "@/components/changes/changes-provider";
import { AssistantProvider } from "@/features/assistant/assistant-provider";
import { CalendarProvider } from "@/features/calendar/calendar-provider";
import type { CalendarSnapshot } from "@/features/calendar/types";
import { FocusProvider } from "@/features/focus/focus-provider";
import type { FocusSnapshot } from "@/features/focus/state";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import type { Snapshot } from "@/features/tasks/types";
import type { AssistantEvent, CardEntry } from "@/lib/assistant";
import { instantOf } from "@/lib/due-date";
import { renderWithMessages } from "@/test/render";

import { TodayView } from "./today-view";


const navigation = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => navigation.path,
  useSearchParams: () => new URLSearchParams(),
}));
const api = vi.hoisted(() => ({
  loadTask: vi.fn(),
  sendChange: vi.fn(),
  loadSnapshot: vi.fn(),
  loadCalendar: vi.fn(),
  sendUndo: vi.fn(),
  sendFocus: vi.fn(),
  loadFocus: vi.fn(),
}));
vi.mock("@/features/tasks/api", () => ({
  loadSnapshot: api.loadSnapshot,
  loadTask: api.loadTask,
  sendChange: api.sendChange,
}));
vi.mock("@/features/calendar/api", () => ({ loadCalendar: api.loadCalendar }));
vi.mock("@/features/focus/api", () => ({
  loadFocus: api.loadFocus,
  loadTotal: vi.fn(async () => ({ total: 0 })),
  sendFocus: api.sendFocus,
}));
vi.mock("@/components/changes/api", () => ({ sendUndo: api.sendUndo }));

const zone = "Europe/Berlin";
const day = "2027-05-03";
const now = instantOf(day, "12:00", zone).getTime();

const tasks: Snapshot = {
  readAt: now,
  meta: { projects: [], tags: [], inboxOpen: 0, timeZone: zone },
  lists: { today: { open: [], completed: [], completedTotal: 0 } },
};
const calendar: CalendarSnapshot = { readAt: now, from: day, to: day, timeZone: zone, tasks: [] };
const focus: FocusSnapshot = {
  state: {
    now: new Date(now).toISOString(),
    session: null,
    rounds: 0,
    suggested: "focus",
    lengths: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 },
    lastTask: null,
  },
  day: [],
  timeZone: zone,
};

const entry = (title: string, values: Partial<CardEntry> = {}): CardEntry => ({
  estimateMinutes: null,
  id: title,
  title,
  date: day,
  time: "13:00",
  lastDate: null,
  completed: false,
  priority: "none",
  repeats: false,
  project: null,
  version: 1,
  ...values,
});

type Stream = {
  body: unknown;
  signal: AbortSignal;
  /** In pieces of this many bytes, which cut lines and letters. */
  send: (events: AssistantEvent[], piece?: number) => Promise<void>;
  end: () => Promise<void>;
};
const streams: Stream[] = [];
let refusal: Response | "offline" | undefined;
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
  if (refusal === "offline") throw new TypeError("offline");
  if (refusal) return refusal;
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (given) => void (controller = given) });
  const signal = init.signal!;
  signal.addEventListener("abort", () => controller.error(new DOMException("", "AbortError")));
  streams.push({
    body: JSON.parse(init.body as string),
    signal,
    async send(events, piece = 7) {
      const bytes = new TextEncoder().encode(
        events.map((event) => `${JSON.stringify(event)}\n`).join(""),
      );
      for (let at = 0; at < bytes.length; at += piece) {
        controller.enqueue(bytes.slice(at, at + piece));
      }
      await settle();
    },
    async end() {
      controller.close();
      await settle();
    },
  });
  return new Response(body);
});

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  navigation.path = "/";
  streams.length = 0;
  refusal = undefined;
  vi.useFakeTimers({ now, toFake: ["Date"] });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("scrollTo", vi.fn());
  api.loadSnapshot.mockResolvedValue({ status: "offline" });
  api.loadCalendar.mockResolvedValue({ status: "offline" });
  api.loadTask.mockResolvedValue({ status: "offline" });
  api.loadFocus.mockResolvedValue({ status: "offline" });
  api.sendChange.mockResolvedValue({ outcome: { status: "not_found" } });
  api.sendFocus.mockResolvedValue({ status: "offline" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function app(
  page: "today" | "other" = "today",
  extra: ReactNode = null,
  given: { tasks?: Snapshot; focus?: FocusSnapshot } = {},
) {
  return (
    <ChangesProvider>
      <FocusProvider>
        <TasksProvider>
          <CalendarProvider>
            <AssistantProvider>
              {page === "today" ? (
                <TodayView
                  tasks={given.tasks ?? tasks}
                  calendar={calendar}
                  focus={given.focus ?? focus}
                  now={now}
                  chat
                />
              ) : (
                <p data-elsewhere />
              )}
              {extra}
            </AssistantProvider>
          </CalendarProvider>
        </TasksProvider>
      </FocusProvider>
    </ChangesProvider>
  );
}

const input = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Frag Daymo" });
const log = () => screen.getByRole("log");
const button = (name: string) => screen.getByRole("button", { name });

async function ask(text: string) {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.keyDown(input(), { key: "Enter" });
  await settle();
  return streams.at(-1)!;
}

const started = (name = "search_tasks", writes = false): AssistantEvent => ({
  type: "tool",
  status: "started",
  id: name,
  name,
  writes,
});
type Card = Extract<AssistantEvent, { card?: unknown }>["card"];
const finished = (card: Card, ok = true, name = "search_tasks"): AssistantEvent[] => [
  started(name, card?.type !== "entries"),
  { type: "tool", status: "finished", id: name, name, ok, card },
];

describe("the chat on Today", () => {
  it("shows an answer that arrives in pieces, with its cards in order, as text only", async () => {
    renderWithMessages(app());
    const stream = await ask("Was steht an?");
    expect(stream.body).toEqual({ messages: [{ role: "user", text: "Was steht an?" }] });
    expect(input().value).toBe("");

    await stream.send(
      [
        { type: "text", text: "Zwei Dinge für <b>heute</b> ü" },
        ...finished({ type: "entries", entries: [entry("VPS einrichten")], total: 3 }),
        { type: "text", text: "Mehr ist nicht.\nhttps://example.org" },
        { type: "done", reason: "stop" },
      ],
      3,
    );

    expect(log().textContent).toMatch(
      /Zwei Dinge für <b>heute<\/b> ü.*VPS einrichten.*und 2 weitere Einträge.*Mehr ist nicht\./s,
    );
    // Two blocks, as the text of two steps has no separator.
    expect(within(log()).getByText(/^Zwei Dinge/).textContent).not.toContain("Mehr");
    expect(log().querySelector("b, a, img")).toBeNull();
    expect(screen.queryByText("Arbeitet …")).toBeNull();
  });

  it("does not send with Shift+Enter or while an input method composes", async () => {
    renderWithMessages(app());
    fireEvent.change(input(), { target: { value: "Hallo" } });
    fireEvent.keyDown(input(), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("puts an example into the input without sending it", () => {
    renderWithMessages(app());
    fireEvent.click(button("Was steht diese Woche an?"));
    expect(input().value).toBe("Was steht diese Woche an?");
    expect(document.activeElement).toBe(input());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("completes an entry of a card through the tasks, only that date of a series", async () => {
    renderWithMessages(app());
    const stream = await ask("Was steht an?");
    const repeating = entry("Sport", { repeats: true, occurrenceDate: day });
    await stream.send(finished({ type: "entries", entries: [repeating], total: 1 }));

    fireEvent.click(within(log()).getByRole("checkbox"));
    await settle();

    expect(api.sendChange.mock.calls[0]![0]).toEqual({
      type: "complete",
      id: "Sport",
      input: { occurrenceDate: day, expectedVersion: 1 },
    });
  });

  it("reads the lists again after a change and undoes all of it, the last first", async () => {
    api.sendUndo.mockImplementation(async ({ changeId }) => ({
      outcome: { status: "ok", changeId: `undo-${changeId}`, versions: [] },
      parts: {},
    }));
    renderWithMessages(app());
    const stream = await ask("Trag einen Spaziergang ein");
    api.loadSnapshot.mockClear();
    await stream.send(
      finished({
        type: "change",
        change: "created",
        changeIds: ["first", "second"],
        entry: entry("Spaziergang", {
          date: "2027-05-04",
          time: "12:00",
          estimateMinutes: 90,
        }),
      }),
    );

    expect(within(log()).getByText("Angelegt · Morgen, 12:00 bis 13:30")).toBeTruthy();
    expect(api.loadSnapshot).toHaveBeenCalled();

    fireEvent.click(button("Rückgängig: Spaziergang"));
    await settle();
    await settle();

    expect(api.sendUndo.mock.calls.map(([change]) => change.changeId)).toEqual(["second", "first"]);
    expect(within(log()).getByText("Rückgängig gemacht")).toBeTruthy();
    // It is gone, so there is nothing to open.
    expect(within(log()).queryByRole("button", { name: /^Spaziergang/ })).toBeNull();
  });

  it("stops at the change that cannot be undone and says how far it got", async () => {
    api.sendUndo
      .mockResolvedValueOnce({ outcome: { status: "ok", changeId: "u", versions: [] }, parts: {} })
      .mockResolvedValueOnce({ outcome: { status: "refused", reason: "Nein" }, parts: {} });
    renderWithMessages(app());
    const stream = await ask("Ändere das");
    await stream.send(
      finished(
        {
          type: "change",
          change: "updated",
          changeIds: ["a", "b", "c"],
          entry: entry("Bericht"),
        },
        // Also of a call that failed after it had changed something.
        false,
      ),
    );

    fireEvent.click(button("Rückgängig: Bericht"));
    await settle();
    await settle();

    expect(api.sendUndo).toHaveBeenCalledTimes(2);
    expect(within(log()).getByText("Nur 1 von 3 Schritten wurde zurückgenommen.")).toBeTruthy();
  });

  it("shows a focus session without undo, and pauses the one that runs", async () => {
    const session = {
      id: "s",
      kind: "focus" as const,
      status: "running" as const,
      taskId: null,
      taskTitle: "Bericht",
      plannedSeconds: 1500,
    };
    renderWithMessages(app());
    const stream = await ask("Starte den Fokus");
    await stream.send(
      finished({ type: "focus", change: "started", changeIds: ["f"], session }),
    );

    expect(within(log()).getByText("Fokus gestartet · 25 Min.")).toBeTruthy();
    expect(within(log()).queryByRole("button", { name: /Rückgängig/ })).toBeNull();
  });

  it.each([
    ["bad_key", "OpenRouter lehnt den Schlüssel ab.", false],
    ["no_credit", "Bei OpenRouter ist kein Guthaben mehr.", true],
    ["rate_limited", "Zu viele Anfragen.", true],
    ["no_provider", "keinen Anbieter", true],
    ["refused", "abgelehnt", false],
    ["timeout", "zu lange gedauert", true],
    ["offline", "Keine Verbindung.", true],
    ["unavailable", "nicht erreichbar", true],
    ["too_long", "Leere den Chat.", false],
    ["key_removed", "entfernt oder ersetzt", false],
    ["internal", "schiefgelaufen", true],
    ["something_new", "Das hat nicht geklappt.", true],
  ])("says what an error of the kind %s means", async (kind, text, again) => {
    renderWithMessages(app());
    const stream = await ask("Hallo");
    await stream.send([{ type: "error", kind: kind as "internal" }]);

    expect(screen.getByRole("alert").textContent).toContain(text);
    expect(!!screen.queryByRole("button", { name: "Erneut versuchen" })).toBe(again);
  });

  it.each([
    [409, "no_key", "Es ist kein Schlüssel hinterlegt."],
    [409, "busy", "noch in Arbeit"],
    [413, "", "zu lang"],
    [403, "", "nicht angenommen"],
    [500, "", "schiefgelaufen"],
  ])("says why a request was refused with %i %s", async (status, error, text) => {
    refusal = new Response(JSON.stringify({ error }), { status });
    renderWithMessages(app());
    await ask("Hallo");
    expect(screen.getByRole("alert").textContent).toContain(text);
  });

  it("tries again without a second copy of the message", async () => {
    refusal = "offline";
    renderWithMessages(app());
    await ask("Hallo");
    expect(screen.getByRole("alert").textContent).toContain("Keine Verbindung.");

    refusal = undefined;
    fireEvent.click(button("Erneut versuchen"));
    await settle();

    // The request may have got through, so it is not the same question again.
    expect(streams[0]!.body).toMatchObject({
      messages: [{ text: "Hallo" }, { text: "" }, { text: expect.stringContaining("Mach weiter") }],
    });
    expect(within(log()).getAllByText("Hallo")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks to go on only once while there is no connection", async () => {
    refusal = "offline";
    renderWithMessages(app());
    await ask("Hallo");
    for (let time = 0; time < 3; time++) {
      fireEvent.click(button("Erneut versuchen"));
      await settle();
    }
    expect(within(log()).getAllByText("Weiter")).toHaveLength(1);
  });

  it("does not ask the same again if the connection was lost before any tool", async () => {
    renderWithMessages(app());
    const stream = await ask("Trag Zahnarzt ein");
    await stream.end();
    expect(screen.getByRole("alert").textContent).toContain("Vielleicht wurde schon");
    fireEvent.click(button("Erneut versuchen"));
    await settle();
    expect(within(log()).getByText("Weiter")).toBeTruthy();
    expect(streams[1]!.body).toMatchObject({
      messages: [{ role: "user" }, { role: "assistant", text: "" }, { role: "user" }],
    });
  });

  it("does not repeat a change when trying again, but asks to go on", async () => {
    renderWithMessages(app());
    const stream = await ask("Trag ein");
    await stream.send([
      ...finished(
        { type: "change", change: "created", changeIds: ["c"], entry: entry("Neu") },
        true,
        "create_task",
      ),
      started("update_task", true),
    ]);
    await stream.end();

    expect(screen.getByRole("alert").textContent).toBe(
      "Die Antwort ist abgerissen. Vorher wurde schon etwas geändert.",
    );
    fireEvent.click(button("Erneut versuchen"));
    await settle();

    expect(streams[1]!.body).toEqual({
      messages: [
        { role: "user", text: "Trag ein" },
        {
          role: "assistant",
          text: "",
          tools: [{ name: "create_task", ids: ["Neu"] }, { name: "update_task" }],
        },
        {
          role: "user",
          text: "Mach weiter. Prüfe zuerst, was schon erledigt wurde, und wiederhole es nicht.",
        },
      ],
    });
    expect(within(log()).getAllByText("Trag ein")).toHaveLength(1);
    expect(within(log()).getByText("Weiter")).toBeTruthy();
    expect(button("Rückgängig: Neu")).toBeTruthy();
    expect(document.activeElement).toBe(input());
  });

  it("goes on also if a writing tool was only started", async () => {
    renderWithMessages(app());
    const stream = await ask("Lösche");
    await stream.send([started("move_to_trash", true), { type: "error", kind: "timeout" }]);
    expect(screen.getByRole("alert").textContent).toContain("Vielleicht wurde schon");
    fireEvent.click(button("Erneut versuchen"));
    await settle();
    expect(within(log()).getByText("Weiter")).toBeTruthy();
  });

  it("asks the same again if only reading tools ran", async () => {
    renderWithMessages(app());
    const stream = await ask("Was steht an?");
    await stream.send([
      ...finished({ type: "entries", entries: [entry("Alt")], total: 1 }),
      { type: "error", kind: "timeout" },
    ]);
    fireEvent.click(button("Erneut versuchen"));
    await settle();
    expect(streams[1]!.body).toEqual({ messages: [{ role: "user", text: "Was steht an?" }] });
    expect(within(log()).getAllByText("Was steht an?")).toHaveLength(1);
  });

  const series = (title: string, date: string) =>
    entry(title, { id: "Serie", repeats: true, occurrenceDate: date, date });
  const change = (values: object) =>
    finished(
      { type: "change", change: "updated", changeIds: ["x"], ...values } as Card,
      true,
      "update_task",
    );

  async function withDates() {
    renderWithMessages(app());
    const stream = await ask("Was steht an?");
    await stream.send(
      finished({
        type: "entries",
        entries: [series("Sport", day), series("Sport", "2027-05-04")],
        total: 2,
      }),
    );
    return stream;
  }
  const boxes = () => within(log()).queryAllByRole("checkbox");

  it("shows a completed and a changed date of a series in the cards above", async () => {
    const stream = await withDates();
    await stream.send(
      change({
        change: "completed",
        target: { id: "Serie", date: day },
        entry: entry("Sport", { id: "Einzeln", completed: true }),
      }),
    );
    expect(boxes()[0]!.getAttribute("aria-checked")).toBe("true");
    expect(boxes()[1]!.getAttribute("aria-checked")).toBe("false");

    await stream.send(
      change({
        target: { id: "Serie", date: "2027-05-04" },
        entry: entry("Schwimmen", { id: "Anders", date: "2027-05-05" }),
      }),
    );
    expect(boxes()[1]!.getAttribute("aria-label")).toContain("Schwimmen");
    // The box is of the task that the date is now.
    fireEvent.click(boxes()[1]!);
    await settle();
    expect(api.sendChange.mock.calls[0]![0]).toEqual({
      type: "complete",
      id: "Anders",
      input: { expectedVersion: 1 },
    });
  });

  it("marks a trashed date, and all dates of a trashed series", async () => {
    const stream = await withDates();
    await stream.send(change({ change: "trashed", target: { id: "Serie", date: day } }));
    expect(boxes()).toHaveLength(1);
    expect(within(log()).getByText("In den Papierkorb gelegt · Heute")).toBeTruthy();

    await stream.send(change({ change: "trashed", target: { id: "Serie" } }));
    expect(boxes()).toHaveLength(0);
  });

  it("offers no undo for a change of the timer", async () => {
    renderWithMessages(app());
    const stream = await ask("Starte");
    await stream.send(
      finished(
        { type: "change", change: "updated", changeIds: ["f"], timer: true },
        false,
        "start_focus",
      ),
    );
    expect(within(log()).getByText("Fokus-Timer geändert")).toBeTruthy();
    expect(within(log()).queryByRole("button", { name: /Rückgängig/ })).toBeNull();
  });

  it("says nothing of an undo once it was redone", async () => {
    api.sendUndo.mockImplementation(async ({ changeId }) => ({
      outcome: { status: "ok", changeId: `undo-${changeId}`, versions: [] },
      parts: {},
    }));
    let undo!: (changeId: string, title: string, redo?: boolean) => void;
    const History = () => {
      const { history } = useChanges();
      useEffect(() => {
        undo = history.undo;
      });
      return null;
    };
    renderWithMessages(app("today", <History />));
    const stream = await ask("Trag ein");
    await stream.send(
      finished({ type: "change", change: "updated", changeIds: ["a"], entry: entry("Neu") }),
    );
    fireEvent.click(button("Rückgängig: Neu"));
    await settle();
    expect(within(log()).getByText("Rückgängig gemacht")).toBeTruthy();

    await act(async () => undo("undo-a", "Neu", true));
    await settle();
    expect(within(log()).queryByText("Rückgängig gemacht")).toBeNull();
    expect(within(log()).queryByRole("button", { name: "Rückgängig: Neu" })).toBeNull();
  });

  it("announces that an answer stopped at a limit", async () => {
    renderWithMessages(app());
    const stream = await ask("Alles");
    await stream.send([{ type: "done", reason: "step_limit" }]);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
    const said = screen.queryAllByRole("status").map((node) => node.textContent);
    expect(said.join()).toContain("an einer Grenze angehalten");
  });

  it("leaves no text of a cleared chat anywhere on the page", async () => {
    renderWithMessages(app());
    const stream = await ask("Streng geheime Frage");
    await stream.send([
      { type: "text", text: "Geheime Antwort" },
      { type: "done", reason: "stop" },
    ]);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
    expect(document.body.textContent).toContain("Antwort: Geheime Antwort");

    fireEvent.click(button("Chat leeren"));

    expect(document.body.textContent).not.toMatch(/[Gg]eheim/);
    expect(input().value).toBe("");
    expect(input().getAttribute("autocomplete")).toBe("off");
  });

  it("reads again after clearing during a write, also a little later", async () => {
    renderWithMessages(app());
    const stream = await ask("Trag ein");
    await stream.send([started("create_task", true)]);
    api.loadSnapshot.mockClear();

    fireEvent.click(button("Chat leeren"));
    await settle();
    const first = api.loadSnapshot.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 2_100)));
    expect(api.loadSnapshot.mock.calls.length).toBeGreaterThan(first);
  });

  it("says beside the schedule what it does not show", async () => {
    const late = {
      id: "Alt",
      title: "Steuer",
      notes: "",
      priority: "none" as const,
      status: "open" as const,
      dueDate: "2027-05-01",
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
    const running = {
      id: "s",
      kind: "focus",
      status: "running",
      taskId: null,
      taskInTrash: false,
      title: "Bericht",
      plannedSeconds: 1500,
      elapsedSeconds: 0,
      startedAt: new Date(now).toISOString(),
      pausedAt: null,
      pausedSeconds: 0,
      endedAt: null,
      version: 1,
    };
    renderWithMessages(
      app("today", null, {
        tasks: {
          ...tasks,
          lists: { today: { open: [late], completed: [], completedTotal: 0 } },
        },
        focus: { ...focus, state: { ...focus.state, session: running as never } },
      }),
    );
    // Beside the schedule; on a phone it is there once there is a chat.
    const line = screen.getByRole("region", { name: "Außerdem heute" });
    fireEvent.click(within(line).getByRole("button", { name: "1 überfällig" }));
    expect(within(line).getByRole("checkbox", { name: /Steuer/ })).toBeTruthy();
    fireEvent.click(within(line).getByRole("button", { name: "Beenden" }));
    expect(api.sendFocus.mock.calls[0]![0]).toMatchObject({ type: "finish", id: "s" });

    await ask("Hallo");
    expect(screen.getAllByRole("region", { name: "Außerdem heute" })).toHaveLength(2);
  });

  it("says nothing beside the schedule without anything to say", () => {
    renderWithMessages(app());
    expect(screen.queryByRole("region", { name: "Außerdem heute" })).toBeNull();
  });

  it("stops on request, and when the page is left, and keeps the chat", async () => {
    const page = renderWithMessages(app());
    const first = await ask("Eins");
    await first.send([{ type: "text", text: "Also" }]);
    fireEvent.click(button("Antwort abbrechen"));
    await settle();
    expect(first.signal.aborted).toBe(true);
    expect(within(log()).getByText("Abgebrochen.")).toBeTruthy();
    expect(document.activeElement).toBe(input());

    const second = await ask("Zwei");
    page.rerender(app("other"));
    await settle();
    expect(second.signal.aborted).toBe(true);
    page.rerender(app());
    expect(within(log()).getByText("Eins")).toBeTruthy();
    expect(within(log()).getByText("Zwei")).toBeTruthy();
  });

  it("clears the chat with the button and at the login, and stores nothing", async () => {
    const stored = vi.spyOn(Storage.prototype, "setItem");
    const page = renderWithMessages(app());
    const address = window.location.href;
    const stream = await ask("Geheim");
    fireEvent.click(button("Chat leeren"));
    expect(stream.signal.aborted).toBe(true);
    expect(screen.queryByText("Geheim")).toBeNull();
    expect(document.activeElement).toBe(input());

    await ask("Auch geheim");
    navigation.path = "/login";
    page.rerender(app("other"));
    await settle();
    navigation.path = "/";
    page.rerender(app());

    expect(screen.queryByText("Auch geheim")).toBeNull();
    expect(stored).not.toHaveBeenCalled();
    expect(window.location.href).toBe(address);
    stored.mockRestore();
  });

  it("clears the chat when the session has ended", async () => {
    renderWithMessages(app());
    await (await ask("Hallo")).send([{ type: "error", kind: "session_ended" }]);
    expect(within(log()).queryByText("Hallo")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Sitzung ist beendet");
  });

  it("announces an answer once it is whole", async () => {
    renderWithMessages(app());
    const stream = await ask("Hallo");
    await stream.send([{ type: "text", text: "Guten Tag" }]);
    const said = () => screen.queryAllByRole("status").map((node) => node.textContent);
    expect(said()).not.toContain("Antwort: Guten Tag");
    await stream.send([{ type: "done", reason: "stop" }]);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
    expect(said()).toContain("Antwort: Guten Tag");
    expect(log().getAttribute("aria-live")).toBe("off");
  });
});

describe("Today without a key", () => {
  it("has its list and quick add, and nothing of the assistant", () => {
    renderWithMessages(
      <ChangesProvider>
        <FocusProvider>
          <TasksProvider>
            <CalendarProvider>
              <TodayView tasks={tasks} calendar={calendar} focus={focus} now={now} />
            </CalendarProvider>
          </TasksProvider>
        </FocusProvider>
      </ChangesProvider>,
    );
    expect(screen.queryByRole("log")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Frag Daymo" })).toBeNull();
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.getByText("0 Minuten Fokus heute")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Schnell/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
