// @vitest-environment jsdom
// The calendar in memory: steps in the page, reading in advance and again, and
// what shows while days are missing.
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import type Link from "next/link";
import { useSyncExternalStore, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { restoreListeners } from "@/lib/changes/restored";
import { taskListeners } from "@/features/tasks/types";
import { request, sessionResumed } from "@/lib/request";
import { renderWithMessages } from "@/test/render";

import { loadRange, parseAddress } from "./address";
import { loadCalendar } from "./api";
import { CalendarProvider } from "./calendar-provider";
import { CalendarScreen } from "./calendar-screen";
import { task, timed } from "./test-events";
import type { CalendarSnapshot, TaskEntry } from "./types";

type LinkProps = ComponentProps<typeof Link> & { href: string };

const page = vi.hoisted(() => ({ path: "/calendar", listeners: new Set<() => void>() }));
// As Next.js does: its hooks follow `history.pushState` and going back.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => page.path,
  useSearchParams: () => {
    const search = useSyncExternalStore(
      (listener) => {
        page.listeners.add(listener);
        window.addEventListener("popstate", listener);
        return () => {
          page.listeners.delete(listener);
          window.removeEventListener("popstate", listener);
        };
      },
      () => window.location.search,
    );
    return new URLSearchParams(search);
  },
}));
// The link of the app router cannot be loaded here. This one does with a click
// what that one does: a plain one goes to `onNavigate`, others to the browser.
vi.mock("next/link", () => ({
  default: ({ onNavigate, onClick, prefetch, ...props }: LinkProps) => (
    <a
      {...props}
      data-prefetch={String(prefetch)}
      onClick={(event) => {
        onClick?.(event);
        const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0;
        if (event.defaultPrevented || modified || !onNavigate) return;
        event.preventDefault();
        onNavigate({ preventDefault: () => {} });
      }}
    />
  ),
}));
vi.mock("./api", () => ({ loadCalendar: vi.fn() }));
const provided = vi.hoisted(() => ({ pending: [] as { change: unknown }[] }));
const openById = vi.hoisted(() => vi.fn());
vi.mock("@/features/tasks/tasks-provider", () => ({
  useTasks: () => ({ pending: provided.pending, watch: () => () => {}, openById }),
}));
vi.mock("@/components/changes/changes-provider", () => ({
  useParticipant: () => {},
  useHoldErrors: () => {},
  useDialogTurn: () => true,
  useChanges: () => ({
    stamp: () => 1,
    quiet: () => {},
    announce: () => {},
    latestVersion: (_id: string, seen: number) => seen,
    // Never sent, so a change stays on its way.
    sendInTurn: () => {},
  }),
}));

// Thursday, 31 December 2026, 14:00 in Berlin.
const now = Date.parse("2026-12-31T13:00:00Z");
let visibility: DocumentVisibilityState;

/** One task on the Thursday of each week, named after the days that were read. */
function served(from: string, to: string): CalendarSnapshot {
  const tasks: TaskEntry[] = [];
  for (let at = Date.parse(from); at <= Date.parse(to); at += 7 * 86_400_000) {
    const date = new Date(at + 3 * 86_400_000).toISOString().slice(0, 10);
    tasks.push(timed(`Termin ${date}`, `${date}T09:00`, `${date}T10:00`).task);
  }
  const readAt = Date.now();
  return { readAt, from, to, timeZone: "Europe/Berlin", tasks };
}
const serve = () => vi.mocked(loadCalendar).mockImplementation(async (from, to) => served(from, to));

beforeEach(() => {
  vi.useFakeTimers({ now });
  visibility = "visible";
  page.path = "/calendar";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  const push = window.history.pushState.bind(window.history);
  push(null, "", "/calendar?view=week&date=2026-12-31");
  vi.spyOn(window.history, "pushState").mockImplementation((...args) => {
    push(...args);
    for (const listener of page.listeners) listener();
  });
  serve();
});
afterEach(() => {
  cleanup();
  sessionResumed();
  document.documentElement.removeAttribute("data-dragging-entry");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const pass = (time = 0) => act(() => vi.advanceTimersByTimeAsync(time));

async function show() {
  const address = parseAddress(new URLSearchParams(window.location.search), "2026-12-31");
  const { from, to } = loadRange(address);
  const rendered = served(from, to);
  const tree = () => (
    <CalendarProvider>
      <CalendarScreen snapshot={rendered} now={now} />
    </CalendarProvider>
  );
  const result = renderWithMessages(tree());
  await pass();
  return { ...result, tree };
}

const next = () => screen.getByRole("link", { name: "Nächste Woche" });
const previous = () => screen.getByRole("link", { name: "Vorige Woche" });
async function step(link: () => HTMLElement = next) {
  fireEvent.click(link());
  await pass();
}
const entry = (date: string) => screen.queryByRole("button", { name: new RegExp(`Termin ${date}`) });
const asked = () => vi.mocked(loadCalendar).mock.calls.map(([from]) => from);
const status = () => screen.getByRole("status").textContent;

describe("a step in the calendar", () => {
  it("changes the address in the browser and reads the days", async () => {
    await show();
    await step();
    expect(window.location.search).toBe("?view=week&date=2027-01-07");
    expect(entry("2027-01-07")).toBeTruthy();
    expect(asked()).toEqual(["2026-12-28", "2027-01-04"]);
  });

  it("shows days that were read in advance at once, without a request", async () => {
    await show();
    await pass(300);
    expect(asked()).toEqual(["2026-12-28", "2026-12-21", "2027-01-04"]);
    vi.mocked(loadCalendar).mockClear();
    fireEvent.click(next());
    expect(entry("2027-01-07")).toBeTruthy();
    expect(status()).toBe("");
    await pass();
    expect(loadCalendar).not.toHaveBeenCalled();
  });

  it("shows a day of a week that was read without a request", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Dezember" }));
    vi.mocked(loadCalendar).mockClear();
    await step(() => screen.getByRole("link", { name: "Tag" }));
    expect(window.location.search).toBe("?view=day&date=2026-12-31");
    expect(entry("2026-12-31")).toBeTruthy();
    expect(loadCalendar).not.toHaveBeenCalled();
  });

  it("shows the frame and that it loads, and no entries of other days", async () => {
    await show();
    vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
    await step();
    expect(screen.getByRole("region", { name: "Donnerstag, 7. Januar" })).toBeTruthy();
    expect(status()).toBe("Wird geladen …");
    expect(entry("2026-12-31")).toBeNull();
    expect(screen.queryByText(/Keine Termine/)).toBeNull();
    expect(document.querySelector("[aria-busy]")).toBeTruthy();
  });

  it("says that reading failed, and tries again on request", async () => {
    await show();
    vi.mocked(loadCalendar).mockResolvedValue({ status: "offline" });
    await step();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Diese Tage konnten nicht geladen werden.");
    expect(status()).toBe("");
    serve();
    fireEvent.click(within(alert).getByRole("button", { name: "Erneut versuchen" }));
    await pass();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(entry("2027-01-07")).toBeTruthy();
  });

  it("goes back and forth with the history of the browser", async () => {
    await show();
    await step();
    await act(async () => {
      window.history.back();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(window.location.search).toBe("?view=week&date=2026-12-31");
    expect(entry("2026-12-31")).toBeTruthy();
    await act(async () => {
      window.history.forward();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(entry("2027-01-07")).toBeTruthy();
  });

  it("leaves a click with a modifier to the browser", async () => {
    await show();
    fireEvent.click(next(), { metaKey: true });
    expect(window.location.search).toBe("?view=week&date=2026-12-31");
  });

  it("does not show a late answer for other days, but keeps it", async () => {
    await show();
    let answer!: () => void;
    vi.mocked(loadCalendar).mockReturnValueOnce(
      new Promise((resolve) => (answer = () => resolve(served("2027-01-04", "2027-01-10")))),
    );
    await step();
    await step(previous);
    await act(async () => answer());
    expect(entry("2027-01-07")).toBeNull();
    expect(entry("2026-12-31")).toBeTruthy();
    vi.mocked(loadCalendar).mockClear();
    await step();
    expect(entry("2027-01-07")).toBeTruthy();
    expect(loadCalendar).not.toHaveBeenCalled();
  });
});

describe("reading in advance", () => {
  it("asks for one range at a time", async () => {
    await show();
    let open = 0;
    let most = 0;
    vi.mocked(loadCalendar).mockImplementation(async (from, to) => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      open--;
      return served(from, to);
    });
    await pass(5_000);
    expect(most).toBe(1);
    expect(asked()).toHaveLength(3);
  });

  it("waits while stepping fast", async () => {
    await show();
    for (let count = 0; count < 5; count++) {
      fireEvent.click(next());
      await pass(100);
    }
    // The shown days only.
    expect(asked()).toEqual([
      "2026-12-28",
      "2027-01-04",
      "2027-01-11",
      "2027-01-18",
      "2027-01-25",
      "2027-02-01",
    ]);
  });

  it("asks for nothing while the window is hidden", async () => {
    await show();
    vi.mocked(loadCalendar).mockClear();
    visibility = "hidden";
    await pass(10 * 60_000);
    expect(loadCalendar).not.toHaveBeenCalled();
  });
});

describe("reading again", () => {
  it("reads the shown days every minute, and older ones when they are shown", async () => {
    await show();
    await pass(300);
    vi.mocked(loadCalendar).mockClear();
    await pass(61_000);
    expect(asked()).toEqual(["2026-12-28"]);
    vi.mocked(loadCalendar).mockClear();
    fireEvent.click(next());
    expect(entry("2027-01-07")).toBeTruthy();
    await pass();
    expect(asked()).toEqual(["2027-01-04"]);
  });

  it("takes other days as old after a change that was sent", async () => {
    await show();
    await pass(300);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}")));
    await act(() => request("/api/tasks", { method: "POST" }));
    vi.mocked(loadCalendar).mockClear();
    fireEvent.click(next());
    expect(entry("2027-01-07")).toBeTruthy();
    await pass();
    expect(asked()).toEqual(["2027-01-04"]);
  });
});

describe("a change on its way", () => {
  it("stays on screen while the days are read again", async () => {
    const change = { type: "update", id: "Termin 2026-12-31", values: { title: "Neu" } };
    provided.pending = [{ change }];
    await show();
    vi.mocked(loadCalendar).mockClear();
    await pass(61_000);
    expect(loadCalendar).toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: /^Neu/ }).length).toBeGreaterThan(0);
    expect(entry("2026-12-31")).toBeNull();
    provided.pending = [];
  });
});

describe("the end of the session", () => {
  it("drops the other days at the login", async () => {
    const { rerender, tree } = await show();
    await pass(300);
    vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
    page.path = "/login";
    rerender(tree());
    await pass();
    page.path = "/calendar";
    rerender(tree());
    await step();
    expect(entry("2027-01-07")).toBeNull();
    expect(status()).toBe("Wird geladen …");
  });

  it("takes nothing from an answer to a change of the session before", async () => {
    const change = { type: "complete", id: "Termin 2027-01-07" } as const;
    provided.pending = [{ change }];
    const { rerender, tree } = await show();
    page.path = "/login";
    rerender(tree());
    await pass();
    page.path = "/calendar";
    provided.pending = [];
    rerender(tree());
    await pass();
    // Its answer arrives now, signed in again.
    await act(async () => {
      for (const listener of taskListeners) {
        listener(change, { status: "ok" } as never, Date.now() + 60_000);
      }
    });
    await step();
    const box = screen.getByRole("checkbox", { name: "Termin 2027-01-07 erledigt", hidden: true });
    expect(box.getAttribute("aria-checked")).toBe("false");
  });

  it("drops the other days after an answer that says so, and keeps what is on screen", async () => {
    await show();
    await pass(300);
    vi.mocked(loadCalendar).mockResolvedValue({ status: "signed_out" });
    await pass(61_000);
    expect(entry("2026-12-31")).toBeTruthy();
    await step();
    expect(entry("2027-01-07")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Du bist nicht mehr angemeldet");
  });
});

const become = (state: DocumentVisibilityState) =>
  act(async () => {
    visibility = state;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  });

describe("a hidden window", () => {
  it("does not try missing days again, and does at once when it is back", async () => {
    await show();
    vi.mocked(loadCalendar).mockResolvedValue({ status: "offline" });
    await step();
    await become("hidden");
    vi.mocked(loadCalendar).mockClear();
    await pass(10 * 60_000);
    expect(loadCalendar).not.toHaveBeenCalled();
    serve();
    await become("visible");
    expect(entry("2027-01-07")).toBeTruthy();
  });

  it("does not read the new day at midnight until it is seen", async () => {
    window.history.pushState(null, "", "/calendar?view=day");
    await show();
    await become("hidden");
    vi.mocked(loadCalendar).mockClear();
    await pass(11 * 60 * 60_000);
    expect(loadCalendar).not.toHaveBeenCalled();
    await become("visible");
    expect(screen.getByRole("region", { name: "Freitag, 1. Januar, Heute" })).toBeTruthy();
    expect(loadCalendar).toHaveBeenCalled();
  });
});

describe("the history", () => {
  it("gets no entry for the address that is shown already", async () => {
    await show();
    fireEvent.keyDown(document.body, { key: "t" });
    await pass();
    const entries = window.history.length;
    for (let count = 0; count < 3; count++) fireEvent.keyDown(document.body, { key: "t" });
    await pass();
    expect(window.history.length).toBe(entries);
    expect(window.location.search).toBe("?view=week");
  });
});

describe("what was done since days were read", () => {
  const kept = () => act(async () => {});
  /** As the tasks tell it, on whichever page it was done. */
  const done = (change: Parameters<typeof taskListeners extends Set<infer L> ? L : never>[0]) =>
    act(async () => {
      for (const listener of taskListeners) {
        listener(change, { status: "ok" } as never, Date.now() + 1);
      }
    });

  it("ticks a completed task on the days that were read before", async () => {
    vi.mocked(loadCalendar).mockImplementation(async (from, to) => ({
      ...served(from, to),
      tasks: [
        ...served(from, to).tasks,
        ...(from === "2027-01-04" ? [task("Müll", "2027-01-07")] : []),
      ],
    }));
    await show();
    await pass(300);
    await done({ type: "complete", id: "Müll" });
    vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
    await step();
    await kept();
    expect(entry("2027-01-07")).toBeTruthy();
    for (const box of screen.getAllByRole("checkbox", { name: "Müll erledigt", hidden: true })) {
      expect(box.getAttribute("aria-checked")).toBe("true");
    }
  });

  it("keeps a completed task ticked when another one is changed before the read", async () => {
    vi.mocked(loadCalendar).mockImplementation(async (from, to) => ({
      ...served(from, to),
      tasks: [
        ...served(from, to).tasks,
        ...(from === "2027-01-04" ? [task("Müll", "2027-01-07")] : []),
      ],
    }));
    await show();
    await pass(300);
    await step();
    await kept();
    vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
    await done({ type: "complete", id: "Müll" });
    await done({ type: "update", id: "x", values: {} });
    for (const box of screen.getAllByRole("checkbox", { name: "Müll erledigt", hidden: true })) {
      expect(box.getAttribute("aria-checked")).toBe("true");
    }
  });

  it.each([
    ["a project went to the trash", () => done({ type: "project-trash", id: "p" })],
    ["a project was changed", () => done({ type: "project-update", id: "p", values: {} })],
    [
      "something was restored",
      () => act(async () => restoreListeners.forEach((listener) => listener(Date.now() + 1))),
    ],
  ])("does not show days read before %s, and reads them again", async (_, change) => {
    await show();
    await pass(300);
    vi.mocked(loadCalendar).mockClear();
    await change();
    vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
    await step();
    expect(entry("2027-01-07")).toBeNull();
  });

  it("does not show days that cannot be put right", async () => {
    await show();
    await pass(300);
    await done({ type: "update", id: "x", values: { dueDate: "2027-01-07" } });
    vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
    await step();
    expect(entry("2027-01-07")).toBeNull();
    expect(status()).toBe("Wird geladen …");
  });

  it("is not taken from a read while something is dragged", async () => {
    await show();
    document.documentElement.setAttribute("data-dragging-entry", "");
    await step();
    expect(entry("2027-01-07")).toBeNull();
    await act(async () => {
      document.documentElement.removeAttribute("data-dragging-entry");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(entry("2027-01-07")).toBeTruthy();
  });
});

describe("reading in advance that did not work", () => {
  it("is tried again after the next good read", async () => {
    await show();
    vi.mocked(loadCalendar).mockResolvedValueOnce({ status: "offline" });
    await pass(300);
    vi.mocked(loadCalendar).mockClear();
    await pass(61_000);
    expect(asked()).toEqual(["2026-12-28", "2026-12-21", "2027-01-04"]);
  });

  it("goes on when the window is visible again", async () => {
    await show();
    visibility = "hidden";
    await pass(300);
    vi.mocked(loadCalendar).mockClear();
    await become("visible");
    expect(asked()).toEqual(["2026-12-21", "2027-01-04"]);
  });
});

describe("another zone", () => {
  it("shows no days that were read in the old one", async () => {
    await show();
    await pass(300);
    vi.mocked(loadCalendar).mockImplementation(async (from, to) => ({
      ...served(from, to),
      timeZone: "America/New_York",
    }));
    await pass(61_000);
    vi.mocked(loadCalendar).mockReturnValue(new Promise(() => {}));
    await step();
    expect(entry("2027-01-07")).toBeNull();
    expect(status()).toBe("Wird geladen …");
  });
});

describe("for a screen reader", () => {
  it("says the days once the stepping has stopped", async () => {
    await show();
    await pass(300);
    fireEvent.click(next());
    await pass(100);
    fireEvent.click(previous());
    await pass(100);
    fireEvent.click(next());
    expect(status()).toBe("");
    await pass(500);
    expect(status()).toBe("4. Jan. – 10. Jan. 2027");
  });
});

describe("a swipe on the touch pad", () => {
  const wheel = (deltaX: number, more: WheelEventInit = {}) =>
    fireEvent.wheel(screen.getByRole("group", { name: "Zeitplan" }), { deltaX, ...more });

  it("steps by one in the view, and keeps the browser from going back", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    await show();
    // False if the default was prevented.
    expect(wheel(80)).toBe(false);
    await pass();
    expect(window.location.search).toBe("?view=week&date=2027-01-07");
    wheel(80);
    await pass();
    expect(window.location.search).toBe("?view=week&date=2027-01-07");
  });

  it("does nothing on a phone, while zooming or during a drag", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    await show();
    wheel(80);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    wheel(80, { ctrlKey: true });
    document.documentElement.setAttribute("data-dragging-entry", "");
    wheel(80);
    await pass();
    expect(window.location.search).toBe("?view=week&date=2026-12-31");
  });
});
