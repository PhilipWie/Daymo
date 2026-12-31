// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { NavLink } from "./nav-link";

const path = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));

const name = "Aufgaben";

describe("NavLink", () => {
  it.each([
    ["/tasks", "/tasks", "page"],
    ["/tasks", "/tasks/123", "true"],
    ["/tasks", "/tasks-archive", null],
    ["/tasks", "/", null],
    ["/", "/", "page"],
    ["/", "/tasks", null],
  ])("marks %s on %s with %s", (href, pathname, current) => {
    path.current = pathname;

    renderWithMessages(<NavLink href={href}>{name}</NavLink>);

    expect(screen.getByRole("link", { name }).getAttribute("aria-current")).toBe(current);
  });

  it("marks a section on a page that belongs to it", () => {
    path.current = "/trash";

    renderWithMessages(
      <NavLink href="/tasks" also={["/trash"]}>
        {name}
      </NavLink>,
    );

    expect(screen.getByRole("link", { name }).getAttribute("aria-current")).toBe("true");
  });
});
