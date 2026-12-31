// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { NameDialog } from "./name-dialog";
import type { Meta } from "./types";
import type { NameEditor } from "./use-name-editor";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

const editor = { key: 1, kind: "tag", values: { name: "", color: "" } } as NameEditor;
const actions = {
  onClose: vi.fn(),
  onChange: vi.fn(),
  onSubmit: vi.fn(),
  onRemove: vi.fn(),
  onDiscard: vi.fn(),
  onSaveAsNew: vi.fn(),
};
const meta = { projects: [], tags: [] } as unknown as Meta;

describe("NameDialog", () => {
  it("goes to the field when the name is refused", () => {
    const { rerender } = renderWithMessages(
      <NameDialog editor={editor} meta={meta} {...actions} />,
    );
    const save = screen.getByRole("button", { name: "Speichern" });
    save.focus();

    rerender(<NameDialog editor={{ ...editor, error: "nameRequired" }} meta={meta} {...actions} />);

    const name = screen.getByRole("textbox", { name: "Name" });
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBeTruthy();

    // The same again after another press.
    save.focus();
    rerender(<NameDialog editor={{ ...editor, error: "nameRequired" }} meta={meta} {...actions} />);
    expect(document.activeElement).toBe(name);
  });
});
