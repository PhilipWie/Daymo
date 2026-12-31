// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { noRepeat } from "@/lib/recurrence/repeat";
import { renderWithMessages } from "@/test/render";

import { RepeatInputs } from "./repeat-inputs";

describe("RepeatInputs", () => {
  it("ties the error of the weekdays to their boxes", () => {
    renderWithMessages(
      <RepeatInputs
        repeat={{ ...noRepeat, mode: "custom", unit: "WEEKLY" }}
        errors={{ weekdays: "Wähle einen Tag." }}
        readOnly={false}
        onChange={vi.fn()}
      />,
    );

    const box = screen.getByRole("checkbox", { name: "Montag" });
    expect(box.getAttribute("aria-invalid")).toBe("true");
    const error = document.getElementById(box.getAttribute("aria-describedby")!);
    expect(error!.textContent).toBe("Wähle einen Tag.");
  });
});
