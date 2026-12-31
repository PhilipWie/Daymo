// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import messages from "@/messages/en.json";

import { SessionActions } from "./session-actions";

vi.mock("@/app/(app)/settings/actions", () => ({ logoutOtherDevices: vi.fn() }));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.useRealTimers();
});

function submit() {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <SessionActions />
    </NextIntlClientProvider>,
  );
  const button = screen.getByRole("button", { name: "Log out" });
  const form = button.closest("form")!;
  // jsdom does not navigate, and would say so.
  form.addEventListener("submit", (event) => event.preventDefault());
  vi.useFakeTimers();
  fireEvent.submit(form);
  return { button, form };
}

const unload = () =>
  act(() => {
    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    vi.runAllTimers();
  });

describe("logout button", () => {
  it("posts to the logout and stays pending while the browser leaves", () => {
    const { button, form } = submit();
    unload();

    expect(form.getAttribute("method")).toBe("post");
    expect(form.getAttribute("action")).toBe("/logout");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(sessionStorage.length).toBe(1);
  });

  it("works again after a warning about unsaved changes", () => {
    const warn = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    const { button } = submit();
    unload();
    window.removeEventListener("beforeunload", warn);

    expect(button.getAttribute("aria-disabled")).toBeNull();
  });
});
