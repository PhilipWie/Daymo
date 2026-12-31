// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";

import type { Outcome } from "./api";
import { useBlockEditor, type Command, type Core } from "./use-block-editor";

afterEach(cleanup);

function setup() {
  const commands: Command[] = [];
  let key = 0;
  const core: Core = {
    send: (command) => void commands.push(command),
    nextKey: () => (key += 1),
    latestVersion: (_id, seen) => seen,
    announce: vi.fn(),
    undoable: vi.fn(),
    report: vi.fn(),
    explain: () => "failed",
    hush: () => {},
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
  const { result } = renderHook(() => useBlockEditor(core), { wrapper });
  return { core, commands, editors: () => result.current };
}

const lost: Outcome = { status: "offline" };
/** The answer to a create that the server already had. */
const had = (id: string): Outcome => ({
  status: "ok",
  item: {
    id,
    taskId: "task-1",
    startsAt: "2027-05-03T09:00:00.000Z",
    endsAt: "2027-05-03T09:30:00.000Z",
    version: 1,
  },
  changed: false,
  changeId: null,
  versions: [],
});

/** Plans a block, loses the answer, and sends it again. */
function sendTwice({ commands, editors }: ReturnType<typeof setup>) {
  act(() =>
    editors().openNew({ id: "task-1", title: "Ablage" }, "UTC", { day: "2027-05-03", minute: 540 }),
  );
  act(() => editors().save(editors().editor!));
  act(() => commands[0]!.done(lost));
  act(() => editors().save(editors().editor!));
}

describe("a create that finds its block saved", () => {
  it("says planned", () => {
    const test = setup();
    sendTwice(test);
    act(() => test.commands[1]!.done(had(test.commands[0]!.change.id)));

    expect(test.core.announce).toHaveBeenCalledWith("„Ablage“ eingeplant");
    expect(test.editors().editor).toBeUndefined();
  });

  it("offers to undo it if the first answer arrived after all", () => {
    const test = setup();
    sendTwice(test);
    const { id } = test.commands[0]!.change;
    act(() => test.commands[0]!.late({ ...had(id), changed: true, changeId: "change-1" } as Outcome));
    act(() => test.commands[1]!.done(had(id)));

    expect(test.core.undoable).toHaveBeenCalledWith("„Ablage“ eingeplant", "change-1", "Ablage");
  });
});
