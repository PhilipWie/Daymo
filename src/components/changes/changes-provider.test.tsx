// @vitest-environment jsdom
// The shared messages and undo, with an invented participant and no feature.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";

import { sendUndo } from "./api";
import {
  ChangesProvider,
  useChanges,
  useHoldErrors,
  useParticipant,
} from "./changes-provider";

vi.mock("next/navigation", () => ({ usePathname: () => "/notes" }));
vi.mock("./api", () => ({ sendUndo: vi.fn() }));

afterEach(cleanup);
beforeEach(() => vi.resetAllMocks());

const participant = {
  ask: () => ({ notes: "all" }),
  take: vi.fn(() => true),
  reload: vi.fn(async () => {}),
};

let changes: ReturnType<typeof useChanges>;
function Notes() {
  useParticipant(participant);
  const value = useChanges();
  useEffect(() => {
    changes = value;
  });
  return null;
}

function Dialog({ open }: { open: boolean }) {
  useHoldErrors(open);
  return null;
}

async function offerAndUndo() {
  render(
    <NextIntlClientProvider locale="de" messages={de}>
      <ChangesProvider>
        <Notes />
      </ChangesProvider>
    </NextIntlClientProvider>,
  );
  act(() => changes.undoable("Notiz gelöscht.", "change", "Notiz"));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: de.History.undo }));
  });
}

describe("ChangesProvider", () => {
  it("undoes from the message and hands the participant its part", async () => {
    vi.mocked(sendUndo).mockResolvedValue({
      outcome: { status: "ok", changeId: "undo", versions: [] },
      parts: { notes: ["Notiz"] },
    });
    await offerAndUndo();

    expect(vi.mocked(sendUndo).mock.calls[0]![2]).toEqual({ notes: "all" });
    expect(participant.take).toHaveBeenCalledWith({ notes: ["Notiz"] });
    expect(participant.reload).not.toHaveBeenCalled();
    expect(screen.getByText("Rückgängig gemacht: „Notiz“.")).not.toBeNull();
  });

  it("has the participant load again if an undo brought no part for it", async () => {
    vi.mocked(sendUndo).mockResolvedValue({
      outcome: { status: "ok", changeId: "undo", versions: [] },
      parts: {},
    });
    participant.take.mockReturnValueOnce(false);
    await offerAndUndo();

    expect(participant.reload).toHaveBeenCalled();
  });

  it("shows a failure as an error that no later message replaces", async () => {
    vi.mocked(sendUndo).mockResolvedValue({ outcome: { status: "offline" } });
    await offerAndUndo();
    const dismiss = () => screen.getByRole("button", { name: de.Common.dismiss });
    const error = screen.getByText(/Notiz/, { selector: "p.whitespace-pre-line" }).textContent;

    act(() => changes.inform("Etwas anderes."));

    expect(screen.getByText(error!, { selector: "p.whitespace-pre-line" })).not.toBeNull();
    fireEvent.click(dismiss());
    expect(screen.queryByText(error!, { selector: "p.whitespace-pre-line" })).toBeNull();
  });

  it("hides older errors as long as one dialog holds them back", () => {
    const view = (first: boolean, second: boolean) => (
      <NextIntlClientProvider locale="de" messages={de}>
        <ChangesProvider>
          <Notes />
          <Dialog open={first} />
          {second && <Dialog open />}
        </ChangesProvider>
      </NextIntlClientProvider>
    );
    const shown = () => document.querySelector("p.whitespace-pre-line")?.textContent ?? "";
    const { rerender } = render(view(false, false));
    act(() => changes.report("Alter Fehler."));

    act(() => changes.quiet());
    rerender(view(true, true));
    expect(shown()).not.toContain("Alter Fehler.");

    act(() => changes.report("Neuer Fehler."));
    expect(shown()).toBe("Neuer Fehler.");

    // One lets go by closing, the other by unmounting.
    rerender(view(false, true));
    expect(shown()).toBe("Neuer Fehler.");

    rerender(view(false, false));
    expect(shown()).toContain("Alter Fehler.");
  });
});
