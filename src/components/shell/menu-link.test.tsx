// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { MenuLink } from "./menu-link";

const location = vi.hoisted(() => ({ path: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => location.path }));

it.each([
  ["/tasks", "/tasks", "page"],
  ["/tasks/search", "/tasks/search", "page"],
  ["/tasks/search", "/tasks", null],
])("on %s, an exact link to %s is current: %s", (path, href, current) => {
  location.path = path;
  renderWithMessages(<MenuLink exact href={href} icon={null} name="Ziel" />);
  expect(screen.getByRole("link").getAttribute("aria-current")).toBe(current);
});
