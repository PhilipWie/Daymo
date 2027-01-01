// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { AppShell } from "./app-shell";

const text = { add: "Erfassen", content: "Inhalt" };
const location = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.path,
  useSearchParams: () => new URLSearchParams(),
}));

function show(path: string) {
  location.path = path;
  return renderWithMessages(
    <AppShell openTasks={0} lists={null} onCover={() => {}} quickAdd={<button>{text.add}</button>}>
      {text.content}
    </AppShell>,
  );
}

describe("AppShell on phones", () => {
  it.each(["/", "/calendar"])("has no menu button and no round quick add on %s", (path) => {
    const view = show(path);
    expect(screen.queryByRole("button", { name: "Menü" })).toBeNull();
    expect(view.container.querySelector("[data-quick-add]")).toBeNull();
    // The one of the sidebar stays, for its key.
    expect(screen.getAllByRole("button", { name: "Erfassen" })).toHaveLength(1);
  });

  it("has both elsewhere", () => {
    const view = show("/focus");
    expect(screen.getByRole("button", { name: "Menü" })).toBeTruthy();
    expect(view.container.querySelector("[data-quick-add]")).not.toBeNull();
  });
});
