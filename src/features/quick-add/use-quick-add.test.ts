// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Core } from "@/features/tasks/core";
import { emptyDraft } from "@/features/tasks/draft";
import type { Quiet } from "@/features/tasks/use-task-editors";

import { useQuickAdd } from "./use-quick-add";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

function setup() {
  let key = 0;
  const core = { nextKey: () => ++key, inform: vi.fn(), announce: vi.fn() };
  const hook = renderHook(() => useQuickAdd(core as unknown as Core, async () => undefined));
  const run = (step: () => void) => act(async () => step());
  return { core, run, quick: () => hook.result.current };
}

describe("quick add", () => {
  it("asks before typed text is lost, and closes a blank field at once", async () => {
    const { run, quick } = setup();
    await run(() => quick().open(null));
    await run(() => quick().type("Angefangen"));
    await run(() => quick().close());
    expect(quick().quickAdd).toMatchObject({ text: "Angefangen", confirming: true });
    expect(quick().unsaved).toBe(true);
    // A second Escape goes back to the field and never discards.
    await run(() => quick().close());
    expect(quick().quickAdd).toMatchObject({ text: "Angefangen", confirming: false });

    await run(() => quick().type("  "));
    await run(() => quick().close());
    expect(quick().quickAdd).toBeUndefined();
  });

  it("empties the field and follows what becomes of the task", async () => {
    const { core, run, quick } = setup();
    const quiet: Quiet[] = [];
    const create = (_: unknown, told: Quiet) => `id-${quiet.push(told)}`;
    await run(() => quick().open(null));
    const submit = () => quick().submit({ ...emptyDraft, title: "Milch" }, create);

    await run(() => quick().type("Milch"));
    await run(submit);
    expect(quick().quickAdd).toMatchObject({ text: "", sent: { id: "id-1", title: "Milch" } });
    // The dialog with the input takes over, so it is no longer "being saved".
    await run(() => quiet[0]!.failed());
    expect(quick().quickAdd!.sent).toBeUndefined();

    await run(submit);
    await run(() => quiet[1]!.saved());
    expect(quick().quickAdd!.sent).toMatchObject({ id: "id-2", created: true });

    // Saved after quick add was closed: said by a message with a link.
    await run(submit);
    await run(() => quick().discard());
    await run(() => quiet[2]!.saved());
    expect(core.inform).toHaveBeenCalledWith("created", expect.objectContaining({ href: "/tasks/inbox" }));
  });
});
