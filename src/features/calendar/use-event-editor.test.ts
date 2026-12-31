// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { timed } from "./test-events";
import { useEventEditor, type Command, type Core } from "./use-event-editor";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

const event = timed("Demo", "2026-12-31T09:00", "2026-12-31T10:00");
const saved = (item = event, changed = true) => ({
  status: "ok" as const,
  item,
  changed,
  changeId: changed ? "change" : null,
  versions: [],
});

function setup() {
  let key = 0;
  const sent: Command[] = [];
  const core = {
    send: (command: Command) => sent.push(command),
    nextKey: () => ++key,
    latestVersion: (_: string, seen: number) => seen,
    timeZone: () => "Europe/Berlin",
    announce: vi.fn(),
    undoable: vi.fn(),
    report: vi.fn(),
    explain: (outcome: { status: string }) => outcome.status,
    hush: () => {},
  };
  const hook = renderHook(() => useEventEditor(core satisfies Core));
  const run = (step: () => void) => act(async () => step());
  const hooked = () => hook.result.current;
  const editor = () => hooked().editor!;
  const type = (title: string) =>
    run(() => hooked().put({ ...editor(), draft: { ...editor().draft, title } }));
  return { sent, core, run, hooked, editor, type };
}

describe("useEventEditor", () => {
  it("creates once on a double click and offers to undo", async () => {
    const { sent, core, run, hooked, editor, type } = setup();
    await run(() => hooked().openNew({ day: "2026-12-31" }));
    await type("New");
    await run(() => {
      hooked().save(editor());
      hooked().save(editor());
    });
    expect(sent).toHaveLength(1);
    expect(editor().saving).toBe(true);
    await run(() => sent[0]!.done(saved()));
    expect(hooked().editor).toBeUndefined();
    expect(core.undoable).toHaveBeenCalledWith("notice.created", "change", "New");
  });

  it("explains what is wrong and sends nothing", async () => {
    const { sent, run, hooked, editor } = setup();
    await run(() => hooked().openNew());
    await run(() => hooked().save(editor()));
    expect(sent).toHaveLength(0);
    expect(editor().errors).toEqual({ title: "error.titleMissing" });
  });

  it.each(["offline", "timeout", "signed_out"] as const)(
    "brings the input back after %s, also when the dialog was closed",
    async (status) => {
      const { sent, run, hooked, editor, type } = setup();
      await run(() => hooked().openNew());
      await type("Kept");
      await run(() => hooked().save(editor()));
      const id = editor().newId;
      await run(() => hooked().close());
      expect(hooked().editor).toBeUndefined();
      expect(hooked().unsaved).toBe(false);

      await run(() => sent[0]!.done({ status }));
      expect(editor()).toMatchObject({ draft: { title: "Kept" }, failure: status, saving: false });
      expect(hooked().unsaved).toBe(true);
      await run(() => hooked().save(editor()));
      expect(sent[1]!.request()).toMatchObject({ type: "create", input: { id, title: "Kept" } });
    },
  );

  it("shows a conflict, and saves again on the new version or takes it over", async () => {
    const { sent, run, hooked, editor, type } = setup();
    await run(() => hooked().openEvent(event));
    await type("Mine");
    await run(() => hooked().save(editor()));
    const current = { ...event, title: "Theirs", version: 2 };
    await run(() => sent[0]!.done({ status: "conflict", current }));
    expect(editor()).toMatchObject({
      draft: { title: "Mine" },
      conflict: { current, intent: "save" },
    });

    await run(() => hooked().save(editor()));
    expect(sent[1]!.request()).toMatchObject({ input: { title: "Mine", expectedVersion: 2 } });
    await run(() => sent[1]!.done({ status: "conflict", current: { ...current, version: 3 } }));
    // Nothing that the user sees changed, so it carries on.
    expect(sent[2]!.request()).toMatchObject({ input: { expectedVersion: 3 } });

    await run(() => sent[2]!.done({ status: "conflict", current: { ...event, version: 4 } }));
    await run(() => hooked().takeOver(editor()));
    expect(editor()).toMatchObject({ draft: { title: "Demo" }, base: { version: 4 } });
    expect(editor().conflict).toBeUndefined();
  });

  it("asks before discarding, and trashes with the version", async () => {
    const { sent, core, run, hooked, editor, type } = setup();
    await run(() => hooked().openEvent(event));
    await type("Changed");
    await run(() => hooked().close());
    expect(editor().confirming).toBe(true);
    await run(() => hooked().trash(editor()));
    expect(sent[0]!.request()).toEqual({
      type: "trash",
      id: event.id,
      input: { expectedVersion: 1 },
    });
    await run(() => sent[0]!.done(saved()));
    expect(core.undoable).toHaveBeenCalledWith("notice.trashed", "change", "Demo");
  });

  it("closes a dialog whose late answer says that it was saved", async () => {
    const { sent, run, hooked, editor, type } = setup();
    await run(() => hooked().openEvent(event));
    await type("Slow");
    await run(() => hooked().save(editor()));
    await run(() => sent[0]!.done({ status: "timeout" }));
    await run(() => sent[0]!.late(saved()));
    expect(hooked().editor).toBeUndefined();
  });

  it("keeps the input of an event that is gone, to save it as new", async () => {
    const { sent, run, hooked, editor, type } = setup();
    await run(() => hooked().openEvent(event));
    await type("Still wanted");
    await run(() => hooked().save(editor()));
    await run(() => sent[0]!.done({ status: "not_found" }));
    expect(editor().gone).toBe(true);
    await run(() => hooked().saveAsNew(editor()));
    expect(sent[1]!.request()).toMatchObject({
      type: "create",
      input: { title: "Still wanted", start: "2026-12-31T09:00" },
    });
  });
});
