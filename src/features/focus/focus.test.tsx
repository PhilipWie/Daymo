// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import type { FocusReply, ListedSessionView } from "@/lib/focus";
import de from "@/messages/de.json";

import { FocusNavLabel } from "./focus-nav-label";
import { FocusProvider } from "./focus-provider";
import { FocusView } from "./focus-view";
import { LengthSettings } from "./length-settings";
import type { FocusSnapshot } from "./state";

vi.mock("next/navigation", () => ({ usePathname: () => "/focus" }));

const t = de.Focus;
const START = Date.parse("2027-05-03T12:00:00Z");
/** How far the clock of the server is ahead of the one of the browser. */
const AHEAD = 90_000;
const lengths = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 };
const serverNow = () => Date.now() + AHEAD;
const iso = (time: number) => new Date(time).toISOString();

type Sent = { type: string; id?: string; input: Record<string, unknown> };

let session: ListedSessionView | null;
let day: ListedSessionView[];
let sent: Sent[];
let reads: number;
/** What the next request gets instead of the usual answer. */
let next: ((body?: Sent) => Promise<unknown> | undefined) | undefined;

function made(changes: Partial<ListedSessionView> = {}): ListedSessionView {
  return {
    id: "one",
    kind: "focus",
    taskId: "task",
    title: "Ablage",
    projectColor: null,
    taskInTrash: false,
    status: "running",
    plannedSeconds: 1500,
    startedAt: iso(serverNow()),
    pausedAt: null,
    pausedMs: 0,
    endedAt: null,
    version: 1,
    createdAt: iso(serverNow()),
    updatedAt: iso(serverNow()),
    ...changes,
  };
}

const state = () => {
  // A session whose time is up is completed, as the server does it.
  if (session?.status === "running") {
    const end = Date.parse(session.startedAt) + session.plannedSeconds * 1000 + session.pausedMs;
    if (end <= serverNow()) {
      const done = { ...session, status: "completed" as const, endedAt: iso(end) };
      day = day.map((each) => (each.id === done.id ? done : each));
      session = null;
    }
  }
  return {
    now: iso(serverNow()),
    session,
    lengths,
    rounds: day.filter((each) => each.status === "completed").length,
    suggested: day.some((each) => each.status === "completed") ? "short_break" : "focus",
  } as const;
};

const answered = (result: FocusReply["result"]): FocusReply => ({ result, state: state(), day });
const done = (item = session): FocusReply =>
  answered({ status: "ok", item, changed: true, changeId: "change", versions: [] });

function serve(body: Sent): FocusReply {
  if (body.type === "start") {
    session = made({ id: body.input.id as string, kind: body.input.kind as "focus", title: null });
    day = [...day, session];
  } else if (body.type === "pause" || body.type === "resume") {
    session = {
      ...session!,
      status: body.type === "pause" ? "paused" : "running",
      pausedAt: body.type === "pause" ? iso(serverNow()) : null,
      version: session!.version + 1,
    };
  } else if (body.type === "finish" || body.type === "cancel") {
    const status = body.type === "finish" ? "completed" : "cancelled";
    const ended = { ...session!, status, endedAt: iso(serverNow()) } as ListedSessionView;
    day = [ended];
    session = null;
    return done(ended);
  }
  return done();
}

const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
  const body = init.body ? (JSON.parse(init.body as string) as Sent) : undefined;
  if (body) sent.push(body);
  else reads++;
  const other = next?.(body);
  if (other) next = undefined;
  const value = await (other ?? Promise.resolve(body ? serve(body) : { state: state(), day }));
  return { ok: true, status: 200, json: async () => value };
});

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  vi.stubGlobal("fetch", fetchMock);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  session = null;
  day = [];
  sent = [];
  reads = 0;
  next = undefined;
  document.title = "Fokus · Daymo";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  visibility("visible");
});

function visibility(value: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
}

/** In two steps, as a message appears a moment after the answer. */
async function wait(ms = 0) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  if (ms >= 200) await act(() => vi.advanceTimersByTimeAsync(150));
}

async function open(page: "focus" | "settings" = "focus") {
  const initial: FocusSnapshot = { state: state(), day, timeZone: "UTC" };
  render(
    <NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
      <ChangesProvider>
        <FocusProvider>
          <main>
            <nav>
              <FocusNavLabel initial={initial} />
            </nav>
            {page === "focus" ? (
              <FocusView initial={initial} />
            ) : (
              <LengthSettings initial={initial} />
            )}
          </main>
        </FocusProvider>
      </ChangesProvider>
    </NextIntlClientProvider>,
  );
  await wait(200);
}

const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => {
  fireEvent.click(button(name));
  await wait(200);
};
const time = () => screen.getByRole("timer").textContent;
const said = () =>
  screen
    .queryAllByRole("status")
    .map((region) => region.textContent)
    .join("|");
/** The text of a message as it is seen, apart from its announcement. */
const message = (text: string) => screen.queryByText(text, { selector: "p:not([role])" });
const lost = () => Promise.reject(new TypeError("offline"));

describe("the time left", () => {
  it("follows the clock of the server, also after sleep", async () => {
    session = made();
    day = [session];
    await open();
    expect(time()).toBe("25:00");
    await wait(10_000);
    expect(time()).toBe("24:50");

    // The computer slept: the clock jumps, no timer has run.
    vi.setSystemTime(Date.now() + 600_000);
    await wait(250);
    expect(time()).toBe("14:50");
    expect(screen.getByRole("timer").getAttribute("aria-live")).toBe("off");
  });

  it("is in the title of the tab, also after a navigation, and leaves it", async () => {
    session = made();
    await open();
    expect(document.title).toBe("25:00 · Fokus · Daymo");
    expect(screen.getByRole("navigation").textContent).toContain("25:00 übrig");

    document.title = "Aufgaben · Daymo";
    await wait(10);
    expect(document.title).toBe("25:00 · Aufgaben · Daymo");

    await click(t.finish);
    expect(document.title).toBe("Aufgaben · Daymo");
    expect(screen.getByRole("navigation").textContent).toBe(de.Shell.focus);
  });
});

describe("reading again", () => {
  it("shows a change of another device, and reads only while visible", async () => {
    await open();
    const before = reads;
    session = made({ status: "paused", pausedAt: iso(serverNow()) });
    await wait(30_000);
    expect(reads).toBe(before + 1);
    expect(button(t.resume)).not.toBeNull();

    visibility("hidden");
    await wait(90_000);
    expect(reads).toBe(before + 1);

    visibility("visible");
    fireEvent(window, new Event("focus"));
    fireEvent(document, new Event("visibilitychange"));
    await wait();
    expect(reads).toBe(before + 2);
    // The network is back.
    fireEvent(window, new Event("online"));
    await wait();
    expect(reads).toBe(before + 3);
  });

  it("ignores a read that started before a change of this page", async () => {
    session = made();
    await open();
    const stale = { state: state(), day };
    let release = () => {};
    next = () => new Promise((resolve) => (release = () => resolve(stale)));
    await wait(1_000);
    fireEvent(window, new Event("focus"));
    await wait();
    await click(t.pause);
    release();
    await wait(200);
    expect(button(t.resume)).not.toBeNull();
  });
});

describe("the actions", () => {
  it("shows them at once, sends the version and ignores a second click", async () => {
    session = made({ version: 3 });
    await open();
    let release = () => {};
    next = (body) => new Promise((resolve) => (release = () => resolve(serve(body!))));
    const pause = button(t.pause);
    pause.focus();
    fireEvent.click(pause);
    await wait();
    // The same element, so it keeps the focus.
    expect(button(t.resume)).toBe(pause);
    expect(document.activeElement).toBe(pause);
    fireEvent.click(pause);
    await wait();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "pause", id: "one", input: { expectedVersion: 3 } });
    release();
    await wait(200);
    expect(said()).toContain(t.said.pause);
  });

  it("moves the focus to the main button after a start and an end", async () => {
    await open();
    const start = button(t.start);
    start.focus();
    fireEvent.click(start);
    await wait(200);
    expect(said()).toContain(t.said.startFocus);
    expect(document.activeElement).toBe(button(t.pause));
    button(t.finish).focus();
    await click(t.finish);
    expect(document.activeElement).toBe(button(t.start));
  });

  it("asks before cancelling", async () => {
    session = made();
    await open();
    await click(t.cancel);
    expect(sent).toHaveLength(0);
    expect(document.activeElement).toBe(button(t.cancelKeep));
    await click(t.cancelConfirm);
    expect(sent.map(({ type }) => type)).toEqual(["cancel"]);
  });

  it("repeats a start without an answer under the same ID", async () => {
    await open();
    next = (body) => (body ? lost() : undefined);
    await click(t.start);
    expect(message(t.notice.noAnswer)).not.toBeNull();
    // Rolled back.
    await click(t.start);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.input.id).toBe(sent[0]!.input.id);

    await click(t.finish);
    await click(t.start);
    expect(sent.at(-1)!.input.id).not.toBe(sent[0]!.input.id);
  });

  it.each([
    ["conflict", t.notice.conflict, "pause"],
    ["already_active", t.notice.alreadyActive, "start"],
  ] as const)("shows the state of the server after %s and repeats nothing", async (status, text, how) => {
    if (how === "pause") session = made();
    await open();
    next = (body) => {
      if (!body) return undefined;
      session = made({ id: "other", title: "Anderes", status: "paused", pausedAt: iso(serverNow()) });
      return Promise.resolve(answered({ status, current: session }));
    };
    await click(how === "pause" ? t.pause : t.start);
    await wait(2_000);
    expect(message(text)).not.toBeNull();
    expect(screen.getByText("Anderes")).not.toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("offers the undo only after a removal", async () => {
    day = [made({ status: "completed", endedAt: iso(serverNow()) })];
    await open();
    next = (body) => {
      if (!body) return undefined;
      day = [];
      return Promise.resolve(done(null));
    };
    await click("Entfernen: Ablage, 12:01");
    expect(sent[0]).toMatchObject({ type: "remove", id: "one" });
    expect(screen.getByText(t.noSessions)).not.toBeNull();
    expect(button(de.History.undo)).not.toBeNull();
  });
});

describe("the task of a session", () => {
  it("is searched and chosen in a dialog, outside the form", async () => {
    await open();
    next = (body) =>
      body && !body.input
        ? Promise.resolve({ items: [{ id: "task", title: "Ablage" }], total: 1 })
        : undefined;
    await click(t.picker.choose);
    const search = screen.getByRole("searchbox", { name: t.picker.search });
    expect(document.activeElement).toBe(search);
    expect(search.closest("form")).toBeNull();
    await wait(300);
    await click("Ablage");
    expect(screen.queryByRole("searchbox")).toBeNull();
    await click(t.start);
    expect(sent.at(-1)).toMatchObject({ type: "start", input: { taskId: "task" } });
  });
});

describe("the planned end", () => {
  it("says once that the time is up and offers what comes next", async () => {
    session = made({ plannedSeconds: 60 });
    day = [session];
    await open();
    await wait(61_000);
    expect(message(t.timeUp.focus)).not.toBeNull();
    expect(button(t.start)).not.toBeNull();
    expect(sent).toHaveLength(0);
    // It stays.
    await wait(60_000);
    expect(screen.getAllByText(t.timeUp.focus, { selector: "p:not([role])" })).toHaveLength(1);

    await click(t.timeUp.start.short_break);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "start", input: { kind: "short_break" } });
    expect(message(t.timeUp.focus)).toBeNull();
  });

  it("says it after sleep too, but not for one that ended on another device before", async () => {
    session = made();
    day = [session];
    await open();
    vi.setSystemTime(Date.now() + 3_600_000);
    fireEvent(window, new Event("focus"));
    await wait(200);
    expect(message(t.timeUp.focus)).not.toBeNull();
    cleanup();

    session = made({ id: "two" });
    day = [session];
    await open();
    day = [{ ...session!, status: "cancelled", endedAt: iso(serverNow()) }];
    session = null;
    vi.setSystemTime(Date.now() + 3_600_000);
    fireEvent(window, new Event("focus"));
    await wait(200);
    expect(message(t.timeUp.focus)).toBeNull();
  });

  it("says nothing about a session that ended before the page was opened", async () => {
    day = [made({ status: "completed", endedAt: iso(serverNow()) })];
    await open();
    await wait(60_000);
    expect(message(t.timeUp.focus)).toBeNull();
  });
});

describe("the settings", () => {
  it("shows an error at the field and saves usable lengths", async () => {
    await open("settings");
    const field = screen.getByRole("spinbutton", { name: t.lengths.short_break });
    fireEvent.change(field, { target: { value: "61" } });
    await click(t.lengths.save);
    expect(sent).toHaveLength(0);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field);
    expect(within(field.parentElement!).getByText("Gib eine ganze Zahl von 1 bis 60 ein.")).toBeTruthy();

    fireEvent.change(field, { target: { value: "10" } });
    await click(t.lengths.save);
    expect(sent[0]).toMatchObject({ type: "lengths", input: { shortBreakMinutes: 10 } });
  });
});
