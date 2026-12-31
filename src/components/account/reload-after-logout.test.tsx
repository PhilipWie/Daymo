// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { markLogout, ReloadAfterLogout } from "./reload-after-logout";

const reload = vi.fn();
const show = (persisted: boolean) =>
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted }));

beforeEach(() => {
  vi.stubGlobal("location", { reload });
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  document.body.hidden = false;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  reload.mockReset();
});

describe("ReloadAfterLogout", () => {
  it("reloads a page that comes back after a logout, and hides it", () => {
    render(<ReloadAfterLogout />);
    markLogout();
    show(true);

    expect(reload).toHaveBeenCalledOnce();
    expect(document.body.hidden).toBe(true);
  });

  it("still works without storage", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(markLogout).not.toThrow();
    vi.restoreAllMocks();
  });

  it("leaves an ordinary restore and a first show alone", () => {
    render(<ReloadAfterLogout />);
    show(true);
    markLogout();
    show(false);

    expect(reload).not.toHaveBeenCalled();
    expect(document.body.hidden).toBe(false);
  });

  it("leaves a page alone that was loaded after the logout, until the next one", () => {
    vi.useFakeTimers({ now: 1000 });
    markLogout();
    render(<ReloadAfterLogout />);
    show(true);
    expect(reload).not.toHaveBeenCalled();

    vi.setSystemTime(2000);
    markLogout();
    show(true);
    expect(reload).toHaveBeenCalledOnce();
  });
});
