// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { isShortcut, setShortcut, shortcutKey } from "./shortcut";

/** What `isShortcut` says to a key press on this element. */
function pressed(target: Element, init: KeyboardEventInit = {}) {
  let answer = false;
  const listen = (event: Event) => (answer = isShortcut(event as KeyboardEvent));
  document.addEventListener("keydown", listen, { once: true });
  const key = { key: shortcutKey, bubbles: true, cancelable: true, ...init };
  target.dispatchEvent(new KeyboardEvent("keydown", key));
  return answer;
}

afterEach(() => {
  document.body.innerHTML = "";
  setShortcut(true);
});

describe("the key of quick add", () => {
  it("is taken on the page", () => {
    expect(pressed(document.body)).toBe(true);
  });

  it.each([
    { key: "N" },
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { shiftKey: true },
    { repeat: true },
    { isComposing: true },
  ])("is left alone with %j", (init) => {
    expect(pressed(document.body, init)).toBe(false);
  });

  it.each(["<input>", "<textarea></textarea>", "<select></select>", "<p contenteditable></p>"])(
    "is left to %s",
    (html) => {
      document.body.innerHTML = html;
      expect(pressed(document.body.firstElementChild!)).toBe(false);
    },
  );

  it("is left alone over an open dialog", () => {
    document.body.innerHTML = "<dialog open></dialog>";
    expect(pressed(document.body)).toBe(false);
  });

  it("can be turned off, and the choice is stored", () => {
    setShortcut(false);
    expect(localStorage.getItem("daymo-quick-add-shortcut")).toBe("off");
    setShortcut(true);
    expect(localStorage.getItem("daymo-quick-add-shortcut")).toBeNull();
  });
});
