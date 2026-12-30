// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { Button } from "./button";

const save = "Speichern";

describe("Button", () => {
  it("is a button that does not submit forms by default", () => {
    const onClick = vi.fn();
    renderWithMessages(<Button onClick={onClick}>{save}</Button>);

    const button = screen.getByRole("button", { name: save });
    fireEvent.click(button);

    expect(button.getAttribute("type")).toBe("button");
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("keeps the focus and ignores clicks while pending", () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((event) => event.preventDefault());
    renderWithMessages(
      <form onSubmit={onSubmit}>
        <Button type="submit" pending onClick={onClick}>
          {save}
        </Button>
      </form>,
    );

    const button = screen.getByRole("button", { name: /^Speichern.*Wird ausgeführt/ });
    button.focus();
    fireEvent.click(button);

    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
