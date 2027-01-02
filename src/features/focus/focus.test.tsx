// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { DOUBLE_CLICK } from "@/components/ui/double-click";
import type { FocusReply, ListedSessionView } from "@/lib/focus";
import type { FocusPeriod } from "@/lib/focus-stats";
import de from "@/messages/de.json";

import { FocusNavLabel } from "./focus-nav-label";
import { FocusProvider } from "./focus-provider";
import { FocusView } from "./focus-view";
import { LengthSettings } from "./length-settings";
import type { FocusSnapshot } from "./state";
import { statsOf } from "./test-stats";

let pathname = "/focus";
// As Next.js does, which follows the history of the browser.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    const push = window.history.pushState;
    window.history.pushState = (...args) => {
      push.apply(window.history, args);
      listener();
    };
    return () => void (window.history.pushState = push);
  };
  return {
    usePathname: () => pathname,
    useSearchParams: () =>
      new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});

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
let offline: boolean;
/** The periods whose numbers were asked for, which `reads` leaves out. */
let periods: string[];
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
  // As the server does it: the same ID again gives the same session.
  const existing = body.type === "start" && day.find(({ id }) => id === body.input.id);
  if (existing) return done(existing);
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

/** The sessions that started on the day that is asked for. */
const dayOf = (url: string) => {
  const date = new URL(url, "http://daymo.test").searchParams.get("date");
  return day.filter((each) => each.startedAt.startsWith(date!));
};

const ok = (value: unknown) => ({ ok: true, status: 200, json: async () => value });
const answer = (period: FocusPeriod) => ({
  state: state(),
  stats: statsOf(day, serverNow(), period),
});

const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  const period = new URL(url, "http://daymo.test").searchParams.get("period") as FocusPeriod | null;
  if (period) {
    periods.push(period);
    if (offline) throw new TypeError("offline");
    return ok(answer(period));
  }
  const body = init.body ? (JSON.parse(init.body as string) as Sent) : undefined;
  if (body) sent.push(body);
  else reads++;
  if (offline) throw new TypeError("offline");
  const other = next?.(body);
  if (other) next = undefined;
  const value = await (other ?? Promise.resolve(body ? serve(body) : { state: state(), day: dayOf(url) }));
  return ok(value);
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
  offline = false;
  periods = [];
  window.history.replaceState(null, "", "/focus");
  pathname = "/focus";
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
  const tree = () => (
    <NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
      <ChangesProvider>
        <FocusProvider>
          <main>
            <nav>
              <FocusNavLabel initial={initial} />
            </nav>
            {page === "focus" ? (
              <FocusView initial={initial} stats={statsOf(day, serverNow())} />
            ) : (
              <LengthSettings initial={initial} />
            )}
          </main>
        </FocusProvider>
      </ChangesProvider>
    </NextIntlClientProvider>
  );
  const view = render(tree());
  await wait(200);
  return () => view.rerender(tree());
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
    expect(screen.getByRole("navigation").textContent).toContain("25 Minuten übrig");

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
    await click(t.allSessions);
    await click("Entfernen: Ablage, 12:01");
    expect(sent[0]).toMatchObject({ type: "remove", id: "one" });
    expect(screen.queryByRole("button", { name: "Entfernen: Ablage, 12:01" })).toBeNull();
    expect(screen.getByText(t.stats.empty)).not.toBeNull();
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
    await click(t.setup);
    await click(t.picker.choose);
    const search = screen.getByRole("searchbox", { name: t.picker.search });
    expect(document.activeElement).toBe(search);
    expect(search.closest("form")).toBeNull();
    await wait(300);
    await click("Ablage");
    expect(screen.queryByRole("searchbox")).toBeNull();
    await click(de.Common.close);
    // The line says what a start would be for.
    expect(screen.getByText("Ablage")).not.toBeNull();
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

/** All that the one notification says. */
const noticed = (text: string) =>
  screen.queryByText((_, element) => !!element?.textContent?.includes(text), {
    selector: "p:not([role])",
  });
/** The computer slept: the clock jumps, no timer has run. */
const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);
const MINUTE = 60_000;
/** Far ahead without running every tick in between, which would take long. */
const jump = async (ms: number) => {
  sleep(ms);
  await wait(250);
};

describe("the planned end, as the server has it", () => {
  it("says nothing for one paused elsewhere while hidden, and says it at the real end", async () => {
    session = made();
    day = [session];
    await open();
    visibility("hidden");
    await jump(10 * MINUTE);
    session = { ...session!, status: "paused", pausedAt: iso(serverNow()), version: 2 };
    day = [session];
    await jump(16 * MINUTE);
    expect(message(t.timeUp.focus)).toBeNull();

    const pausedMs = serverNow() - Date.parse(session!.pausedAt!);
    session = { ...session!, status: "running", pausedAt: null, pausedMs, version: 3 };
    day = [session];
    await wait(1_000);
    visibility("visible");
    fireEvent(window, new Event("focus"));
    await wait(200);
    await jump(16 * MINUTE);
    expect(message(t.timeUp.focus)).not.toBeNull();
  });

  it("asks before it speaks, also when the timer is first after sleep", async () => {
    session = made();
    day = [session];
    await open();
    day = [{ ...session!, status: "cancelled", endedAt: iso(serverNow()) }];
    session = null;
    sleep(60 * MINUTE);
    await wait(250);
    expect(message(t.timeUp.focus)).toBeNull();
    expect(button(t.start)).not.toBeNull();
  });

  it("asks again when the server is a moment behind", async () => {
    session = made({ plannedSeconds: 70 });
    day = [session];
    await open();
    const still = { state: state(), day };
    await wait(69_000);
    next = () => Promise.resolve({ ...still, state: { ...still.state, now: iso(serverNow()) } });
    await wait(1_500);
    expect(message(t.timeUp.focus)).toBeNull();
    await wait(3_000);
    expect(message(t.timeUp.focus)).not.toBeNull();
  });

  it("says it also if the list of the day is older than the state", async () => {
    session = made({ plannedSeconds: 70 });
    day = [session];
    await open();
    const older = day;
    await wait(69_000);
    next = () => Promise.resolve({ state: state(), day: older });
    await wait(1_500);
    expect(message(t.timeUp.focus)).not.toBeNull();
  });

  it("speaks without a network, and takes it back if it was not so", async () => {
    session = made();
    day = [session];
    await open();
    offline = true;
    sleep(26 * MINUTE);
    await wait(250);
    expect(message(t.timeUp.focus)).not.toBeNull();

    offline = false;
    const pausedAt = iso(serverNow() - 16 * MINUTE);
    session = { ...session!, status: "paused", pausedAt, version: 2 };
    day = [session];
    await wait(30_000);
    expect(message(t.timeUp.focus)).toBeNull();

    const pausedMs = serverNow() - Date.parse(pausedAt);
    session = { ...session!, status: "running", pausedAt: null, pausedMs, version: 3 };
    day = [session];
    await wait(30_000);
    await jump(17 * MINUTE);
    expect(message(t.timeUp.focus)).not.toBeNull();
  });

  it("takes it back for one that had ended early", async () => {
    session = made();
    day = [session];
    await open();
    offline = true;
    sleep(26 * MINUTE);
    await wait(250);
    offline = false;
    day = [{ ...session!, status: "cancelled", endedAt: session!.startedAt }];
    session = null;
    await wait(30_000);
    expect(message(t.timeUp.focus)).toBeNull();
  });

  it.each([
    ["was cancelled", "cancelled", false],
    ["was removed", undefined, false],
    ["ran to its end", "completed", true],
  ] as const)("knows about one of the day before that %s", async (_, status, says) => {
    vi.setSystemTime(Date.parse("2027-05-03T23:45:00Z"));
    session = made();
    day = [session];
    await open();
    const endedAt = iso(Date.parse(session!.startedAt) + (says ? 25 : 5) * MINUTE);
    day = status ? [{ ...session!, status, endedAt }] : [];
    session = null;
    sleep(40 * MINUTE);
    await wait(250);
    expect(!!message(t.timeUp.focus)).toBe(says);
  });
});

describe("after the login", () => {
  it("reads again when the network returns", async () => {
    pathname = "/login";
    const rerender = await open();
    pathname = "/focus";
    rerender();
    await wait(1_000);
    const before = reads;
    fireEvent(window, new Event("online"));
    await wait();
    expect(reads).toBe(before + 1);
  });
});

describe("a repeated start", () => {
  /** The server takes it, but neither its answer nor a read arrives. */
  async function lostStart() {
    await open();
    next = (body) => {
      serve(body!);
      offline = true;
      return lost();
    };
    await click(t.start);
    offline = false;
  }

  it("says that another session is active and keeps the choice", async () => {
    await lostStart();
    // Without waiting, or the session of the server would be read before.
    fireEvent.click(button(t.setup));
    fireEvent.click(screen.getByRole("radio", { name: t.kind.short_break }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: de.Common.close }));
    await click(t.start);
    expect(noticed(t.notice.alreadyActive)).not.toBeNull();
    expect(said()).not.toContain(t.said.startBreak);
    await click(t.finish);
    await click(t.setup);
    const kept = screen.getByRole<HTMLInputElement>("radio", { name: t.kind.short_break });
    expect(kept.checked).toBe(true);
  });

  it("starts once more when the first one is over", async () => {
    await lostStart();
    day = [{ ...session!, status: "completed", endedAt: iso(serverNow()) }];
    session = null;
    await click(t.start);
    expect(sent).toHaveLength(3);
    expect(sent[2]!.input.id).not.toBe(sent[0]!.input.id);
    expect(button(t.pause)).not.toBeNull();
  });
});

describe("an action behind another", () => {
  async function slowPause() {
    session = made();
    day = [session];
    await open();
    let answer = () => {};
    let fail = () => {};
    next = (body) =>
      new Promise((resolve, reject) => {
        answer = () => resolve(serve(body!));
        fail = () => reject(new TypeError("offline"));
      });
    await click(t.pause);
    await click(t.finish);
    expect(sent).toHaveLength(1);
    expect(button(t.start)).not.toBeNull();
    return { answer: () => answer(), fail: () => fail() };
  }

  it("is sent after it, with the new version", async () => {
    const first = await slowPause();
    first.answer();
    await wait(200);
    expect(sent.map(({ type }) => type)).toEqual(["pause", "finish"]);
    expect(sent[1]).toMatchObject({ input: { expectedVersion: 2 } });
    expect(said()).toContain(t.said.finish);
  });

  it("is not sent if the first one fails, and says so", async () => {
    const first = await slowPause();
    first.fail();
    await wait(200);
    expect(sent).toHaveLength(1);
    expect(noticed(t.notice.notSent)).not.toBeNull();
    expect(button(t.pause)).not.toBeNull();
  });

  it("says that a third one has to wait, but not for a double click", async () => {
    await slowPause();
    await click(t.start);
    expect(message(t.notice.busy)).toBeNull();
    await wait(600);
    await click(t.start);
    await wait(200);
    expect(message(t.notice.busy)).not.toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("moves the focus back if the second one fails", async () => {
    const first = await slowPause();
    expect(document.activeElement).toBe(button(t.start));
    next = lost;
    first.answer();
    await wait(200);
    expect(sent).toHaveLength(2);
    expect(document.activeElement).toBe(button(t.resume));
  });
});

describe("the name in the navigation", () => {
  it("says whole minutes, which change once a minute", async () => {
    session = made({ plannedSeconds: 120 });
    day = [session];
    await open();
    const nav = screen.getByRole("navigation");
    const spoken = () =>
      [...nav.querySelectorAll(".sr-only")].map((each) => each.textContent).join("");
    expect(nav.querySelector("[aria-hidden]:not(svg)")!.textContent).toBe("02:00");
    expect(spoken()).toContain("2 Minuten übrig");
    await wait(30_000);
    expect(spoken()).toContain("1 Minute übrig");
    await wait(40_000);
    expect(spoken()).toContain("weniger als eine Minute übrig");
    await click(t.pause);
    expect(spoken()).toContain("weniger als eine Minute übrig, pausiert");
  });
});

describe("the focus of the keyboard", () => {
  it("does not jump when the time runs out long after an action", async () => {
    session = made();
    day = [session];
    await open();
    await click(t.pause);
    await click(t.resume);
    (document.activeElement as HTMLElement).blur();
    await jump(26 * MINUTE);
    expect(button(t.start)).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

describe("the full screen", () => {
  let element: Element | null;
  const root = document.documentElement;
  const request = vi.fn<() => Promise<void>>();
  const exit = vi.fn(async () => {
    element = null;
  });
  const enter = async () => {
    element = root;
  };

  /** The browser has a full screen, which answers as `answer` does. */
  function supported(answer: () => Promise<void> = enter) {
    request.mockImplementation(answer);
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(root, "requestFullscreen", { configurable: true, value: request });
  }

  beforeEach(() => {
    element = null;
    request.mockReset();
    exit.mockClear();
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => element,
    });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
  });
  afterEach(() => {
    for (const name of ["fullscreenEnabled", "fullscreenElement", "exitFullscreen"]) {
      Reflect.deleteProperty(document, name);
    }
    Reflect.deleteProperty(root, "requestFullscreen");
    window.history.replaceState(null, "");
  });

  async function running() {
    session = made();
    day = [session];
    return open();
  }
  const openFull = () => click(t.fullScreen.open);
  const view = () => screen.queryByRole("dialog", { name: new RegExp(t.heading.focus) });
  const inView = (name: string) => within(view()!).getByRole("button", { name });
  const press = async (name: string) => {
    fireEvent.click(inView(name));
    await wait(200);
  };
  const escape = async () => {
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await wait(200);
  };
  const left = async () => {
    expect(view()).toBeNull();
    expect(sent).toEqual([]);
    expect(session?.status).toBe("running");
    expect(document.activeElement).toBe(button(t.fullScreen.open));
  };

  it("opens without the full screen of the browser, and leaves with the button", async () => {
    await running();
    await openFull();
    expect(document.activeElement).toBe(inView(t.pause));
    expect(within(view()!).getByRole("timer").textContent).toMatch(/^2[45]:/);

    await press(t.fullScreen.leave);
    await left();
    expect(exit).not.toHaveBeenCalled();
  });

  it("enters the full screen of the browser and ends it on leaving with Escape", async () => {
    supported();
    await running();
    await openFull();
    expect(request).toHaveBeenCalledOnce();
    expect(view()).not.toBeNull();

    await escape();
    await left();
    expect(exit).toHaveBeenCalledOnce();
  });

  it("fills the window without an error when the browser refuses", async () => {
    supported(() => Promise.reject(new TypeError("refused")));
    await running();
    await openFull();
    expect(view()).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    await press(t.fullScreen.leave);
    await left();
    expect(exit).not.toHaveBeenCalled();
  });

  it("does not wait long for the browser, and is shown again when it answers late", async () => {
    let answer = () => {};
    supported(
      () =>
        new Promise<void>((resolve) => {
          answer = () => {
            element = root;
            resolve();
          };
        }),
    );
    const shown = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    await running();
    fireEvent.click(button(t.fullScreen.open));
    await wait(100);
    expect(shown).not.toHaveBeenCalled();
    await wait(500);
    expect(shown).toHaveBeenCalledTimes(1);

    await act(async () => answer());
    expect(shown).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(inView(t.pause));
    shown.mockRestore();
  });

  it("leaves a full screen of the browser that it did not enter", async () => {
    supported();
    element = root;
    await running();
    await openFull();
    await press(t.fullScreen.leave);
    expect(request).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it("closes when the browser leaves its full screen by itself", async () => {
    supported();
    await running();
    await openFull();
    element = null;
    fireEvent(document, new Event("fullscreenchange"));
    await wait(200);
    await left();
    expect(exit).not.toHaveBeenCalled();
  });

  it("closes on the back gesture", async () => {
    await running();
    await openFull();
    await act(async () => {
      window.history.replaceState(null, "");
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    await wait(200);
    await left();
  });

  it("ends the full screen of the browser when the page is left", async () => {
    supported();
    await running();
    await openFull();
    cleanup();
    await wait();
    expect(exit).toHaveBeenCalledOnce();
  });

  it("sends the same requests as the page", async () => {
    await running();
    await openFull();
    await press(t.pause);
    expect(view()!.textContent).toContain(t.paused);
    await press(t.resume);
    await press(t.finish);
    expect(sent).toMatchObject([
      { type: "pause", id: "one", input: { expectedVersion: 1 } },
      { type: "resume", id: "one", input: { expectedVersion: 2 } },
      { type: "finish", id: "one", input: { expectedVersion: 3 } },
    ]);
  });

  it("closes the question of cancel first, and closes after cancelling", async () => {
    await running();
    await openFull();
    await press(t.cancel);
    expect(document.activeElement).toBe(button(t.cancelKeep));
    await escape();
    expect(screen.queryByText(t.cancelTitle)).toBeNull();
    expect(view()).not.toBeNull();

    await press(t.cancel);
    await click(t.cancelConfirm);
    expect(sent).toMatchObject([{ type: "cancel", id: "one" }]);
    expect(view()).toBeNull();
    expect(document.activeElement).toBe(button(t.start));
  });

  it("stays when the time is up and offers the next session", async () => {
    await running();
    await openFull();
    // Only the last seconds run in steps, or the test takes too long beside others.
    vi.setSystemTime(Date.now() + 1_490_000);
    await wait(20_000);
    // A press right after the change counts as the second one of a double press.
    await wait(1_000);
    const over = screen.getByRole("dialog", { name: t.fullScreen.over });
    // The message that the time is up offers it too.
    const next = over.querySelector<HTMLElement>("[data-primary]")!;
    expect(next.textContent).toBe(t.timeUp.start.short_break);
    expect(document.activeElement).toBe(next);

    fireEvent.click(next);
    await wait(200);
    expect(sent).toMatchObject([{ type: "start", input: { kind: "short_break" } }]);
    expect(screen.getByRole("dialog", { name: new RegExp(t.heading.short_break) })).toBeTruthy();
  });

  describe("after finishing, while the answer is slow", () => {
    let release = () => {};
    const slow = () => {
      next = (body) => new Promise((resolve) => (release = () => resolve(serve(body!))));
    };
    const primary = () => screen.getByRole("dialog").querySelector<HTMLElement>("[data-primary]")!;

    it.each(["focus", "short_break"] as const)("holds it back after a %s", async (kind) => {
      // The state before still suggests what the finished session was.
      session = made({ kind });
      day = [session];
      if (kind === "short_break") day = [made({ id: "zero", status: "completed" }), session];
      await open();
      await openFull();
      slow();
      // Its name is that of the kind, so not `inView`.
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: t.finish }));
      await wait(200);
      const held = primary();
      expect(held.getAttribute("aria-disabled")).toBe("true");
      expect(held.textContent).toContain(t.fullScreen.next);
      expect(document.activeElement).toBe(held);
      fireEvent.click(held);
      await wait(1000);
      expect(sent).toHaveLength(1);

      // As the server says it.
      next = undefined;
      release();
      await wait(1000);
      expect(primary()).toBe(held);
      expect(held.getAttribute("aria-disabled")).toBeNull();
      // The stub of the server suggests a break once anything is completed.
      expect(held.textContent).toBe(t.timeUp.start.short_break);
    });

    it("does not start the next session by a double press on finish", async () => {
      await running();
      await openFull();
      await act(async () => {
        fireEvent.click(inView(t.finish));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(document.activeElement).toBe(primary());
      expect(primary().getAttribute("aria-disabled")).toBeNull();
      fireEvent.click(primary());
      await wait(100);
      expect(sent).toHaveLength(1);

      await wait(DOUBLE_CLICK);
      fireEvent.click(primary());
      await wait(200);
      expect(sent).toMatchObject([{ type: "finish" }, { type: "start" }]);
    });

    it("brings the session back when finishing fails", async () => {
      await running();
      await openFull();
      offline = true;
      await press(t.finish);
      expect(inView(t.pause)).toBeTruthy();
    });
  });

  it("opens a paused session and resumes it there", async () => {
    session = made({ status: "paused", pausedAt: iso(serverNow()) });
    day = [session];
    await open();
    await openFull();
    expect(view()!.textContent).toContain(t.paused);
    expect(document.activeElement).toBe(inView(t.resume));
    await press(t.resume);
    expect(sent).toMatchObject([{ type: "resume", id: "one" }]);
    expect(inView(t.pause)).toBeTruthy();
  });

  it("says the round in words", async () => {
    await running();
    await openFull();
    expect(view()!.textContent).toContain("Erste von vier Runden");
  });

  it("stays when the browser leaves its full screen with the question open", async () => {
    supported();
    await running();
    await openFull();
    await press(t.cancel);
    element = null;
    fireEvent(document, new Event("fullscreenchange"));
    await wait(200);
    expect(view()).not.toBeNull();
    expect(screen.getByText(t.cancelTitle)).toBeTruthy();
  });

  it("shows an error of an action inside", async () => {
    await running();
    await openFull();
    offline = true;
    await press(t.pause);
    expect(within(view()!).getByText(t.notice.noAnswer, { selector: "p:not([role])" })).toBeTruthy();
  });
});

describe("the settings", () => {
  it("sends only what was changed", async () => {
    await open("settings");
    const field = screen.getByRole("spinbutton", { name: t.lengths.focus });
    fireEvent.change(field, { target: { value: "50" } });
    await click(t.lengths.save);
    expect(sent[0]!.input).toEqual({ focusMinutes: 50 });
  });

  it("keeps what was typed if saving fails, also after a second press", async () => {
    await open("settings");
    const field = screen.getByRole<HTMLInputElement>("spinbutton", { name: t.lengths.focus });
    fireEvent.change(field, { target: { value: "50" } });
    let fail = () => {};
    next = () => new Promise((_, reject) => (fail = () => reject(new TypeError("offline"))));
    await click(t.lengths.save);
    await click(t.lengths.save);
    expect(sent).toHaveLength(1);
    fail();
    await wait(200);
    expect(field.value).toBe("50");
    expect(message(t.lengths.saved)).toBeNull();
  });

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

describe("the setup of a start", () => {
  it("starts from its dialog, and moves the focus to the main button", async () => {
    await open();
    await click(t.setup);
    expect(screen.getByRole("link", { name: t.lengths.change }).getAttribute("href")).toBe(
      "/settings",
    );
    const field = screen.getByRole("spinbutton", { name: t.minutes });
    fireEvent.change(field, { target: { value: "40" } });
    fireEvent.submit(field.closest("form")!);
    await wait(200);
    expect(sent).toMatchObject([{ type: "start", input: { kind: "focus", minutes: 40 } }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(button(t.pause));
  });

  it("opens with the error for a length that cannot be", async () => {
    await open();
    await click(t.setup);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "181" } });
    await click(de.Common.close);
    await click(t.start);
    const field = screen.getByRole("spinbutton", { name: t.minutes });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field);
    expect(sent).toHaveLength(0);
  });
});

describe("the analysis", () => {
  /** A focus session that ran its 25 minutes, so long before now. */
  const ran = (id: string, ago: number, more: Partial<ListedSessionView> = {}) => {
    const startedAt = serverNow() - ago;
    return made({
      id,
      status: "completed",
      startedAt: iso(startedAt),
      endedAt: iso(startedAt + 25 * MINUTE),
      ...more,
    });
  };
  const HOUR = 60 * MINUTE;

  it("shows one sentence instead of empty charts", async () => {
    await open();
    expect(screen.getByText(t.stats.empty)).not.toBeNull();
    expect(button(t.period.this_week)).not.toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: t.allSessions })).toBeNull();
  });

  it("says the sums and every value of the charts", async () => {
    // Today from 10:00 and 11:00, and last Monday.
    day = [ran("a", 2 * HOUR), ran("b", HOUR), ran("c", 7 * 24 * HOUR + HOUR)];
    await open();
    expect(screen.getByText("50 Min.", { selector: "p.font-display" })).not.toBeNull();
    expect(screen.getByText("25 Min. mehr als letzte Woche bis Montag")).not.toBeNull();
    const perDay = screen.getByRole("list", { name: t.stats.perDay });
    expect(within(perDay).getByText("Montag, 3. Mai: 50 Min.")).not.toBeNull();
    expect(within(perDay).getByText("Dienstag, 4. Mai: nichts")).not.toBeNull();
    const projects = screen.getByRole("list", { name: t.stats.byProject });
    expect(projects.textContent).toBe(`${t.stats.noProject}50 Min.`);
    const grid = screen.getByRole("table", { name: t.stats.times });
    const monday = within(grid).getByRole("row", { name: /Montag/ });
    const cells = within(monday).getAllByRole("cell");
    // From 8 to 20, the columns of 10 and 11 o'clock are filled.
    expect(cells).toHaveLength(13);
    expect(cells.map((cell) => cell.textContent).filter((text) => text !== t.stats.nothing)).toEqual(
      ["25 Min.", "25 Min."],
    );
    expect(screen.getByText("Am meisten zwischen 10 und 12 Uhr")).not.toBeNull();
    expect(cells[2]!.getAttribute("title")).toBe("Montag, 10 Uhr: 25 Min.");
    expect(within(grid).getByRole("columnheader", { name: "9 Uhr" })).not.toBeNull();
    expect(document.body.textContent).toContain("2 Sitzungen");
    expect(document.body.textContent).toContain("im Schnitt 25 Min.");
    expect(document.body.textContent).toContain("0 vorzeitig beendet");
  });

  it("reads another period and keeps it in the address", async () => {
    day = [ran("c", 7 * 24 * HOUR)];
    await open();
    expect(screen.getByText(t.stats.empty)).not.toBeNull();
    await click(t.period.this_week);
    fireEvent.click(screen.getByRole("link", { name: t.period.last_week }));
    await wait(200);
    expect(window.location.search).toBe("?period=last_week");
    expect(periods.at(-1)).toBe("last_week");
    expect(button(t.period.last_week).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("In der Woche davor war es nichts")).not.toBeNull();
    expect(screen.getByRole("table", { name: t.stats.times })).not.toBeNull();
  });

  const choose = async (period: string) => {
    await click(screen.getByRole("button", { expanded: false, name: /Woche|Monat/ }).textContent!);
    fireEvent.click(screen.getByRole("link", { name: period }));
    await wait(200);
  };

  it("does not read the rendered period again", async () => {
    await open();
    expect(periods).toEqual([]);
  });

  it("shows no numbers of another period after a failure, and says that it tries", async () => {
    day = [ran("a", HOUR)];
    await open();
    offline = true;
    await choose(t.period.last_month);
    expect(screen.getByText(t.stats.failed)).not.toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("25 Min.", { selector: "p.font-display" })).toBeNull();
    expect(screen.queryByRole("button", { name: t.allSessions })).toBeNull();

    // Another period while it still fails is loading, then fails in turn.
    let release = () => {};
    offline = false;
    next = () => undefined;
    fetchMock.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve(ok(answer("last_week"))))),
    );
    await choose(t.period.last_week);
    expect(screen.getByText(t.stats.loading)).not.toBeNull();
    expect(screen.queryByText(/als letzte Woche|Woche davor/)).toBeNull();
    await act(async () => release());
    expect(screen.queryByText(t.stats.loading)).toBeNull();
  });

  it("keeps the focus through a retry", async () => {
    day = [ran("a", HOUR)];
    await open();
    offline = true;
    await choose(t.period.last_month);
    offline = false;
    let release = () => {};
    fetchMock.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve(ok(answer("last_month"))))),
    );
    const retry = button(t.stats.retry);
    retry.focus();
    fireEvent.click(retry);
    await wait();
    expect(screen.getByText(t.stats.loading)).not.toBeNull();
    expect(document.activeElement).toBe(retry);
    await act(async () => release());
    expect(screen.queryByText(t.stats.failed)).toBeNull();
    expect(document.activeElement).toBe(button(t.period.last_month));
  });

  it("keeps the numbers when reading the same period again fails", async () => {
    day = [ran("a", HOUR)];
    await open();
    offline = true;
    await wait(61_000);
    expect(screen.getByText(t.stats.failed)).not.toBeNull();
    expect(screen.getByRole("table")).not.toBeNull();
    expect(screen.getByText("25 Min.", { selector: "p.font-display" })).not.toBeNull();
  });

  it.each([false, true])(
    "lists a session again whose removal was undone before the read (a read failed: %s)",
    async (failed) => {
      const removed = ran("a", HOUR);
      day = [removed];
      await open();
      await click(t.allSessions);
      // No read of the numbers answers before the undo is done.
      const held: (() => void)[] = [];
      let holding = true;
      const usual = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((url: string, init: RequestInit) => {
        if (!holding || !url.includes("period=")) return usual(url, init);
        return new Promise((_, reject) => held.push(() => reject(new TypeError("offline"))));
      });
      next = (body) => {
        if (!body) return undefined;
        day = [];
        return Promise.resolve(done(null));
      };
      await click("Entfernen: Ablage, 11:01");
      // Undone, as the server has it again.
      day = [removed];
      if (failed) await act(async () => held.forEach((fail) => fail()));
      holding = false;
      fireEvent(window, new Event("online"));
      await wait(61_000);
      expect(button("Entfernen: Ablage, 11:01")).not.toBeNull();
      fetchMock.mockImplementation(usual);
    },
  );

  it("counts a session once it is finished", async () => {
    await open();
    await click(t.start);
    sleep(10 * MINUTE);
    await click(t.finish);
    expect(screen.getByText("10 Min.", { selector: "p.font-display" })).not.toBeNull();
    expect(document.body.textContent).toContain("1 vorzeitig beendet");
  });

  it("lists all sessions by day, a part at a time, and marks what does not count", async () => {
    day = Array.from({ length: 31 }, (_, index) =>
      ran(`s${index}`, (32 - index) * MINUTE * 30, { status: "cancelled" }),
    );
    await open();
    await click(t.allSessions);
    const removals = () => screen.getAllByRole("button", { name: /^Entfernen/ });
    expect(removals()).toHaveLength(30);
    expect(screen.getByRole("heading", { name: "Montag, 3. Mai" })).not.toBeNull();
    expect(screen.getAllByText(t.status.cancelled)).toHaveLength(30);
    await click(t.showMore);
    expect(removals()).toHaveLength(31);
  });
});
