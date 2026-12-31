// @vitest-environment jsdom
import { act, fireEvent, screen } from "@testing-library/react";
import { StrictMode, useRef, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { Dialog } from "./dialog";
import { DOUBLE_CLICK } from "./double-click";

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

afterEach(() => {
  vi.useRealTimers();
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

/** Lets the time pass in which the X of a dialog still asks. */
function settle() {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + DOUBLE_CLICK + 1 });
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

  it("starts where it is told to", async () => {
    const Focused = () => {
      const field = useRef<HTMLInputElement>(null);
      return (
        <Dialog open title={heading} onClose={vi.fn()} initialFocus={field}>
          <input ref={field} aria-label={body} />
        </Dialog>
      );
    };

    renderWithMessages(<Focused />);

    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: body }));
  });

  it("moves the focus to the content if the opener is gone", async () => {
    const { opener } = await openDialog();
    const main = document.body.appendChild(document.createElement("main"));
    main.tabIndex = -1;
    const parent = opener.parentElement!;
    opener.remove();

    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
    await tick();

    expect(document.activeElement).toBe(main);
    main.remove();
    // React wants to remove it itself.
    parent.append(opener);
  });

  it("leaves closing on Escape to its owner", async () => {
    const { opener, onClose } = await openDialog();

    const cancel = new Event("cancel", { cancelable: true });
    act(() => void screen.getByRole("dialog").dispatchEvent(cancel));
    await tick();

    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(opener);
  });

  it("leaves Escape as a key to its owner too", async () => {
    const { onClose } = await openDialog();

    const handled = fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await tick();

    // Prevented, so that the browser does not close the dialog by itself.
    expect(handled).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens again if its owner keeps it open", async () => {
    const onClose = vi.fn();
    renderWithMessages(
      <Dialog open title={heading} onClose={onClose}>
        <p>{body}</p>
      </Dialog>,
    );

    screen.getByRole<HTMLDialogElement>("dialog").close();

    // It opens some moments after the event, which itself arrives late.
    expect(await screen.findByRole("dialog", { name: heading })).toBeDefined();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("reports when the browser closes it anyway", async () => {
    const { opener, onClose } = await openDialog();

    screen.getByRole<HTMLDialogElement>("dialog").close();
    await tick();

    expect(onClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(opener);
  });

  it("closes by its button with `onDismiss`, while Escape stays on `onClose`", () => {
    const onClose = vi.fn();
    const onDismiss = vi.fn();
    renderWithMessages(
      <Dialog open title={heading} onClose={onClose} onDismiss={onDismiss}>
        <p>{body}</p>
      </Dialog>,
    );
    const button = screen.getByRole("button", { name: "Schließen" });
    // The focus stays where it was, so that nothing moves before the click.
    expect(fireEvent.mouseDown(button)).toBe(false);
    settle();
    fireEvent.click(button);
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("asks all the same by its button right after it opened", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const onClose = vi.fn();
    const onDismiss = vi.fn();
    renderWithMessages(
      <Dialog open title={heading} onClose={onClose} onDismiss={onDismiss}>
        <p>{body}</p>
      </Dialog>,
    );
    const button = screen.getByRole("button", { name: "Schließen" });
    vi.setSystemTime(Date.now() + DOUBLE_CLICK);
    fireEvent.click(button);
    expect(onClose).toHaveBeenCalledOnce();
    expect(onDismiss).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 1);
    fireEvent.click(button);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("takes no press from a held Enter on its button", () => {
    renderWithMessages(
      <Dialog open title={heading} onClose={vi.fn()}>
        <p>{body}</p>
      </Dialog>,
    );
    const button = screen.getByRole("button", { name: "Schließen" });
    // A prevented key press makes no click.
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
  });
});
