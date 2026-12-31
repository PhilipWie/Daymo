// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Command, Core } from "./core";
import { emptyDraft } from "./draft";
import type { TaskView } from "./types";
import { useTaskEditors } from "./use-task-editors";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

const offline = { status: "offline" } as const;

function setup() {
  let key = 0;
  const sent: Command[] = [];
  const core = {
    send: (command: Command) => sent.push(command),
    nextKey: () => ++key,
    latestVersion: (_: string, seen: number) => seen,
    state: () => ({ meta: { tags: [], projects: [] }, lists: {} }),
    announce: () => {},
    inform: () => {},
    report: () => {},
    explain: () => "not saved",
    hush: () => {},
  };
  const subtasks = { add: () => {}, submit: () => {} };
  const hook = renderHook(() => useTaskEditors(core as unknown as Core, subtasks));
  const run = (step: () => void) => act(async () => step());
  return { sent, run, editors: () => hook.result.current };
}

const idOf = (command: Command) => (command.request() as { input: { id: string } }).input.id;

describe("a task that is created without its dialog", () => {
  it("keeps the input and the ID when it cannot be saved", async () => {
    const { sent, run, editors } = setup();
    const quiet = { saved: vi.fn(), failed: vi.fn() };
    let id = "";
    await run(() => (id = editors().create({ ...emptyDraft, title: "Offline" }, quiet)));
    expect(editors().editor).toBeUndefined();

    await run(() => sent[0]!.done(offline));
    expect(quiet.failed).toHaveBeenCalledOnce();
    expect(editors().editor).toMatchObject({ draft: { title: "Offline" }, failure: "not saved" });
    expect(editors().failures).toBe(1);
    expect(editors().unsaved).toBe(true);

    // Saving again from the dialog can create no second task.
    await run(() => editors().save(editors().editor!));
    expect(idOf(sent[1]!)).toBe(id);
  });

  it("is the one that is shown, not an edit that failed before", async () => {
    const { sent, run, editors } = setup();
    const task = {
      id: "t1",
      title: "Vorhanden",
      notes: "",
      priority: "none",
      dueDate: null,
      dueTime: null,
      recurrenceRule: null,
      projectId: null,
      parentId: null,
      tags: [],
      subtasks: [],
      status: "open",
      version: 1,
    } as unknown as TaskView;
    await run(() => editors().openTask(task));
    await run(() =>
      editors().put({ ...editors().editor!, draft: { ...editors().editor!.draft, title: "Neu" } }),
    );
    await run(() => editors().save(editors().editor!));
    await run(() => editors().close());
    const quiet = { saved: () => {}, failed: () => {} };
    await run(() => editors().create({ ...emptyDraft, title: "Ganz neu" }, quiet));
    await run(() => sent[0]!.done(offline));
    await run(() => sent[1]!.done(offline));
    expect(editors().editor!.draft.title).toBe("Neu");

    await run(() => editors().showFailed());
    expect(editors().editor!.draft.title).toBe("Ganz neu");
  });
});
