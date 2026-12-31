// @vitest-environment jsdom
import { act, fireEvent, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { timeZoneOptions } from "@/lib/time-zone";
import messages from "@/messages/de.json";
import { renderWithMessages } from "@/test/render";
import { chooseOption } from "@/test/select";

import { TimeZoneSetting } from "./time-zone-setting";

const options = timeZoneOptions(
  "Europe/Berlin",
  new Date("2026-01-15T12:00:00Z"),
  (zone) => messages.TimeZone.city[zone],
  "de",
);

describe("TimeZoneSetting", () => {
  it("shows the stored zone and sends the chosen one", () => {
    const action = vi.fn(async () => ({ attempt: 1, saved: true }));
    const { container } = renderWithMessages(
      <TimeZoneSetting current="Europe/Berlin" options={options} action={action} />,
    );
    const zone = screen.getByRole("combobox", { name: "Zeitzone" });
    expect(zone.textContent).toBe("Berlin (UTC+1)");

    chooseOption(zone, "Tokio (UTC+9)");
    const form = container.querySelector("form")!;
    expect(new FormData(form).get("timeZone")).toBe("Asia/Tokyo");
    fireEvent.click(screen.getByRole("button", { name: "Zeitzone speichern" }));
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("sends the suggestion, and keeps the focus when its button goes away", async () => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const action = vi.fn<ComponentProps<typeof TimeZoneSetting>["action"]>(async () => ({
      attempt: 1,
      saved: true,
    }));
    const setting = (current: string) => (
      <TimeZoneSetting current={current} options={options} action={action} />
    );
    // Not the zone of the machine that runs the test, so that it is suggested.
    const { rerender } = renderWithMessages(
      setting(here === "Asia/Tokyo" ? "Europe/Berlin" : "Asia/Tokyo"),
    );
    const use = screen.getByRole("button", { name: /verwenden|übernehmen/ });
    use.focus();

    await act(async () => fireEvent.click(use));
    expect(action.mock.calls[0]![1].get("timeZone")).toBe(here);
    // Not before it is saved.
    expect(document.activeElement).toBe(use);
    rerender(setting(here));

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Zeitzone speichern" }));
  });
});
