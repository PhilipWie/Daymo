// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import de from "@/messages/de.json";
import { renderWithMessages } from "@/test/render";

import { PageHeader } from "./page-header";
import { RecordLinks } from "./record-links";

it("leads from the settings to trash and history", () => {
  renderWithMessages(<RecordLinks />);

  expect(screen.getByRole("link", { name: /^Papierkorb/ }).getAttribute("href")).toBe("/trash");
  expect(screen.getByRole("link", { name: /^Verlauf/ }).getAttribute("href")).toBe("/history");
});

it("links back above the title of a page", () => {
  renderWithMessages(
    <PageHeader back={{ href: "/settings", text: de.Settings.back }}>{de.History.title}</PageHeader>,
  );

  expect(screen.getByRole("link", { name: de.Settings.back }).getAttribute("href")).toBe("/settings");
});
