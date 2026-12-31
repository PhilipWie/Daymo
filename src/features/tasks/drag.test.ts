// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";

import { scrollerOf } from "./drag";

afterEach(() => void (document.body.innerHTML = ""));

/** An item inside `outer`, whose content is higher than itself if `full`. */
function build(outer: string, full: boolean) {
  document.body.innerHTML = `${outer}<ul><li></li></ul>`;
  const box = document.body.firstElementChild as HTMLElement;
  box.append(document.querySelector("ul")!);
  Object.defineProperty(box, "scrollHeight", { value: full ? 900 : 300 });
  Object.defineProperty(box, "clientHeight", { value: 300 });
  return { box, item: document.querySelector("li")! };
}

it("scrolls the panel around the list, such as the sidebar", () => {
  const { box, item } = build(`<div style="overflow-y: auto"></div>`, true);
  expect(scrollerOf(item)).toBe(box);
});

it("scrolls the page if the panel has nothing to scroll", () => {
  expect(scrollerOf(build(`<div style="overflow-y: auto"></div>`, false).item)).toBeNull();
  expect(scrollerOf(build(`<div></div>`, true).item)).toBeNull();
});

it("never scrolls the page behind a dialog", () => {
  const { box, item } = build(`<dialog></dialog>`, false);
  expect(scrollerOf(item)).toBe(box);
});
