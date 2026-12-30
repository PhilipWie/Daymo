// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { Dialog } from "./dialog";

const openLabel = "Öffnen";
const heading = "Termin löschen";
const body = "Wirklich löschen?";

// jsdom has no modal dialogs. This follows the standard as far as the component needs it:
// `close` fires later, and only if the dialog was open.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
    this.querySelector("button")?.focus();
  };
  HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.open = false;
    setTimeout(() => this.dispatchEvent(new Event("close")));
  };
});

function Sample({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        {openLabel}
      </button>
      <Dialog
        open={open}
        title={heading}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
      >
        <p>{body}</p>
      </Dialog>
    </>
  );
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

async function openDialog(onClose = vi.fn()) {
  renderWithMessages(
    <StrictMode>
      <Sample onClose={onClose} />
    </StrictMode>,
  );
  const opener = screen.getByRole("button", { name: openLabel });
  opener.focus();
  fireEvent.click(opener);
  await tick();
  return { opener, onClose };
}

describe("Dialog", () => {
  it("opens as a modal dialog named by its title", async () => {
    const { onClose } = await openDialog();

    expect(screen.getByRole("dialog", { name: heading })).toBeDefined();
    // The double effect of strict mode must not count as closing.
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes with its button and returns the focus", async () => {
    const { opener, onClose } = await openDialog();

    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
    await tick();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("reports when the browser closes it, as on Escape", async () => {
    const { opener, onClose } = await openDialog();

    screen.getByRole<HTMLDialogElement>("dialog").close();
    await tick();

    expect(onClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(opener);
  });
});
