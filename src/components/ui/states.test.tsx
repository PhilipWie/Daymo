// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { Inbox } from "lucide-react";
import { describe, expect, it } from "vitest";

import { renderWithMessages } from "@/test/render";

import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { LoadingState } from "./loading-state";

const heading = "Nichts da";
const explanation = "Hier ist noch nichts.";
const next = "Weiter";

describe("states", () => {
  it("shows an empty state with a heading, hidden icon and action", () => {
    const { container } = renderWithMessages(
      <EmptyState
        icon={Inbox}
        title={heading}
        description={explanation}
        action={<button type="button">{next}</button>}
      />,
    );

    expect(screen.getByRole("heading", { level: 2, name: heading })).toBeDefined();
    expect(screen.getByText(explanation)).toBeDefined();
    expect(screen.getByRole("button", { name: next })).toBeDefined();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("fills the live region of the loading state after it is there", async () => {
    renderWithMessages(<LoadingState />);
    const region = screen.getByRole("status");

    expect(region.textContent).toBe("");
    await waitFor(() => expect(region.textContent).toBe("Wird geladen …"));
  });

  it("shows an error with the heading level of its place", () => {
    renderWithMessages(<ErrorState headingLevel={1} title={heading} description={explanation} />);

    expect(screen.getByRole("heading", { level: 1, name: heading })).toBeDefined();
  });
});
