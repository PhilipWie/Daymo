// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithMessages } from "@/test/render";

import { TextField } from "./text-field";

const title = "Titel";
const help = "Höchstens 200 Zeichen";
const problem = "Bitte gib einen Titel ein.";

/** The texts that a screen reader reads as the description of the input. */
function description(input: HTMLElement): (string | null | undefined)[] {
  const ids = input.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent);
}

describe("TextField", () => {
  it("connects the label and the hint with the input", () => {
    renderWithMessages(<TextField label={title} hint={help} />);

    const input = screen.getByRole("textbox", { name: title });

    expect(description(input)).toEqual([help]);
    expect(input.hasAttribute("aria-invalid")).toBe(false);
  });

  it("marks the input as invalid and describes the error", () => {
    renderWithMessages(<TextField label={title} hint={help} error={problem} />);

    const input = screen.getByRole("textbox", { name: title });

    expect(description(input)).toEqual([help, problem]);
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("has no description without a hint or an error", () => {
    renderWithMessages(<TextField label={title} />);

    expect(screen.getByRole("textbox").hasAttribute("aria-describedby")).toBe(false);
  });
});
