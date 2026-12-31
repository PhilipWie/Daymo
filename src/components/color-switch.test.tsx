// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { colorSets } from "@/lib/theme";
import { renderWithMessages } from "@/test/render";

import { ColorSwitch } from "./color-switch";

vi.mock("@/theme/actions", () => ({ setColorSet: vi.fn() }));

describe("colour setting", () => {
  it("offers every set by name, with a dot in its colour", () => {
    renderWithMessages(<ColorSwitch current="blue" />);

    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Grün",
      "Blau",
      "Lila",
      "Rot",
      "Orange",
      "Grau",
    ]);
    expect(buttons.map((button) => button.getAttribute("value"))).toEqual([...colorSets]);
    for (const button of buttons) {
      const dot = button.querySelector("span[data-color]");
      expect(dot?.getAttribute("data-color")).toBe(button.getAttribute("value"));
      expect(dot?.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("marks the chosen set as pressed", () => {
    renderWithMessages(<ColorSwitch current="blue" />);

    expect(screen.getAllByRole("button", { pressed: true })).toEqual([
      screen.getByRole("button", { name: "Blau" }),
    ]);
  });
});
