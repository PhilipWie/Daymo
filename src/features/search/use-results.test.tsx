// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Watcher } from "@/features/tasks/tasks-provider";
import de from "@/messages/de.json";

import { ask } from "./api";
import type { TaskHit } from "./types";
import { useResults } from "./use-results";

const app = vi.hoisted(() => {
  let key = 0;
  const changes = new Set<(...args: unknown[]) => void>();
  const undos = new Set<(ids: string[]) => void>();
  const subscribe = <T,>(all: Set<T>) => (listener: T) => {
    all.add(listener);
    return () => void all.delete(listener);
  };
  return {
    changes,
    undos,
    // The same object in every render, as the provider's functions are stable.
    tasks: {
      watch: subscribe(changes),
      pending: [],
      receive: () => {},
      openTask: () => {},
    },
    shared: {
      watchUndo: subscribe(undos),
      report: () => {},
      settle: () => {},
      stamp: () => ++key,
    },
  };
});
vi.mock("@/features/tasks/tasks-provider", () => ({ useTasks: () => app.tasks }));
vi.mock("@/components/changes/changes-provider", () => ({ useChanges: () => app.shared }));
vi.mock("./api", () => ({ ask: vi.fn() }));

const hit = (id: string, values: Partial<TaskHit> = {}) =>
  ({ id, title: id, status: "open", parent: null, tagIds: [], ...values }) as TaskHit;

/** What the server answers from now on: a search and a check of rows. */
function server(found: TaskHit[], checked: TaskHit[] = []) {
  const reply = {
    total: found.length,
    nextOffset: null,
    dropped: { projects: 0, tags: 0 },
    snapshot: {},
  };
  vi.mocked(ask).mockImplementation((async (body: { type: string }) =>
    body.type === "search"
      ? { ...reply, items: found }
      : { ...reply, items: checked, matching: checked.map(({ id }) => id) }) as typeof ask);
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <NextIntlClientProvider locale="de" messages={de}>
    {children}
  </NextIntlClientProvider>
);

async function searched(found: TaskHit[]) {
  server(found);
  const { result } = renderHook(() => useResults(""), { wrapper });
  await waitFor(() => expect(result.current.results).toBeDefined());
  return result;
}

const rows = (result: Awaited<ReturnType<typeof searched>>) =>
  result.current.results!.rows.map(({ hit }) => `${hit.id} ${hit.status}`);

beforeEach(() => vi.clearAllMocks());

describe("useResults", () => {
  it("asks about all rows after an undo, and shows the answer", async () => {
    const result = await searched([hit("a", { status: "completed" }), hit("b")]);
    server([], [hit("a"), hit("b")]);

    await act(async () => app.undos.forEach((listener) => listener([])));

    expect(vi.mocked(ask).mock.calls.at(-1)![0]).toMatchObject({
      type: "recheck",
      ids: ["a", "b"],
    });
    await waitFor(() => expect(rows(result)).toEqual(["a open", "b open"]));
  });

  it("puts a task that was just created first", async () => {
    const result = await searched([hit("a")]);
    server([], [hit("new")]);
    const change = { type: "create", task: { id: "new", parentId: null } };
    const outcome = { status: "ok" };

    await act(async () =>
      app.changes.forEach((listener) =>
        (listener as Watcher)(...([change, outcome] as unknown as Parameters<Watcher>)),
      ),
    );

    await waitFor(() => expect(rows(result)).toEqual(["new open", "a open"]));
  });
});
