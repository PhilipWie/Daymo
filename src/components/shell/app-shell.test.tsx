// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { AppShell } from "./app-shell";

const content = "Inhalt";
const location = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.path,
  useSearchParams: () => new URLSearchParams(),
}));

const shell = () => (
  <AppShell openTasks={0} lists={null} onCover={() => {}}>
    {content}
  </AppShell>
);

function show(path: string) {
  location.path = path;
  return renderWithMessages(shell());
}

// jsdom applies no media queries: the bar is the first navigation, the tab bar the last.
const bar = () => within(screen.getAllByRole("navigation", { name: "Hauptmenü" })[0]!);
const more = () => bar().getByRole("button", { name: "Mehr" });
const menu = () => within(document.getElementById(more().getAttribute("aria-controls")!)!);
const isOpen = () => more().getAttribute("aria-expanded") === "true";
const current = () =>
  bar()
    .getAllByRole("link")
    .filter((link) => link.hasAttribute("aria-current"))
    .map((link) => [link.textContent, link.getAttribute("aria-current")]);

describe("AppShell on phones", () => {
  it.each(["/", "/calendar", "/tasks", "/focus", "/settings"])(
    "has no menu button and no round quick add on %s",
    (path) => {
      const view = show(path);
      expect(screen.queryByRole("button", { name: "Menü" })).toBeNull();
      expect(view.container.querySelector("[data-quick-add]")).toBeNull();
      expect(view.container.querySelector("[data-plain-page]")).not.toBeNull();
    },
  );
});

describe("the bar", () => {
  it.each([
    ["/", "Heute", "page"],
    ["/tasks", "Aufgaben", "page"],
    ["/tasks/projects/x", "Aufgaben", "true"],
    ["/calendar", "Kalender", "page"],
    ["/focus", "Fokus", "page"],
  ])("marks the current entry on %s", (path, name, value) => {
    show(path);
    expect(current()).toEqual([[name, value]]);
    expect(more().hasAttribute("aria-current")).toBe(false);
  });

  it.each(["/settings", "/trash", "/history"])("marks More on %s", (path) => {
    show(path);
    expect(current()).toEqual([]);
    expect(more().getAttribute("aria-current")).toBe("true");
  });

  it("leads with the logo to Today", () => {
    show("/settings");
    expect(screen.getByRole("link", { name: "Daymo, zu Heute" }).getAttribute("href")).toBe("/");
  });

  it("opens More with the links, and closes it by Escape with the focus back", () => {
    show("/trash");
    expect(screen.queryByRole("link", { name: "Papierkorb" })).toBeNull();

    fireEvent.click(more());
    expect(isOpen()).toBe(true);
    const links = menu().getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Einstellungen", "/settings"],
      ["Papierkorb", "/trash"],
      ["Verlauf", "/history"],
    ]);
    expect(links[1]!.getAttribute("aria-current")).toBe("page");

    links[0]!.focus();
    fireEvent.keyDown(links[0]!, { key: "Escape" });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(more());
  });

  it("closes More for a followed link, a press outside and a second press", () => {
    show("/");
    fireEvent.click(more());
    const link = menu().getByRole("link", { name: "Verlauf" });
    // jsdom cannot navigate.
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(more());

    fireEvent.click(more());
    fireEvent.click(document.querySelector("[data-menu-backdrop]")!);
    expect(isOpen()).toBe(false);

    fireEvent.click(more());
    fireEvent.click(more());
    expect(isOpen()).toBe(false);
  });

  it("closes More when the focus moves on and when the address changes", () => {
    const view = show("/");
    fireEvent.click(more());
    fireEvent.focusIn(bar().getByRole("link", { name: "Fokus" }));
    expect(isOpen()).toBe(false);

    fireEvent.click(more());
    location.path = "/calendar";
    view.rerender(shell());
    expect(isOpen()).toBe(false);
  });
});
