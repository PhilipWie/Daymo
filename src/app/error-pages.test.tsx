// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ErrorView } from "@/components/error-view";
import { OpenListsContext } from "@/components/shell/lists-title";
import { renderWithMessages } from "@/test/render";

import AppErrorPage from "./(app)/error";
import ErrorPage from "./error";
import GlobalError from "./global-error";

// `next/font` only exists in a build of Next.js.
vi.mock("./fonts", () => ({ fontClassName: "" }));
const openQuickAdd = vi.hoisted(() => vi.fn());
vi.mock("@/features/tasks/tasks-provider", () => ({ useTasks: () => ({ openQuickAdd }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/tasks" }));

function clickRetry() {
  fireEvent.click(screen.getByRole("button", { name: "Erneut versuchen" }));
}

describe("error pages", () => {
  it.each([
    ["the error view", ErrorView],
    ["the error page", ErrorPage],
    ["the error page inside the app", AppErrorPage],
    ["the global error page", GlobalError],
  ])("calls retry from %s", (_, Page) => {
    const retry = vi.fn();
    renderWithMessages(<Page retry={retry} />);

    clickRetry();

    expect(retry).toHaveBeenCalledOnce();
  });

  it("moves the focus to its heading", () => {
    renderWithMessages(<AppErrorPage retry={vi.fn()} />);

    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("keeps the lists and quick add of phones inside the app", () => {
    const openLists = vi.fn();
    renderWithMessages(
      <OpenListsContext value={openLists}>
        <AppErrorPage retry={vi.fn()} />
      </OpenListsContext>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Aufgaben, Listen öffnen" }));
    expect(openLists).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Schnell erfassen" }));
    expect(openQuickAdd).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("applies the chosen colour set to the global error page", () => {
    document.cookie = "daymo-color=purple";

    renderWithMessages(<GlobalError retry={vi.fn()} />);

    expect(document.documentElement.getAttribute("data-color")).toBe("purple");
    document.cookie = "daymo-color=; max-age=0";
  });

  it("applies the chosen theme to the global error page", () => {
    document.cookie = "daymo-theme=dark";

    renderWithMessages(<GlobalError retry={vi.fn()} />);

    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    document.cookie = "daymo-theme=; max-age=0";
  });
});
