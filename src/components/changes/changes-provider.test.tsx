// @vitest-environment jsdom
// The shared messages and undo, with an invented participant and no feature.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";

import { sendUndo } from "./api";
import { ChangesProvider, useChanges, useParticipant } from "./changes-provider";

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
});
