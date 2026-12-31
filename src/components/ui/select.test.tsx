// @vitest-environment jsdom
import { act, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isPlainKeyPress } from "@/features/quick-add/shortcut";
import { renderWithMessages } from "@/test/render";
import { chooseOption, optionsOf } from "@/test/select";

import { Dialog } from "./dialog";
import { Select, TYPING_PAUSE } from "./select";

const fruits = ["Apfel", "Birne", "Brombeere", "Éclair", "Erdbeere", "Kiwi"].map((label) => ({
  value: label.toLowerCase(),
  label,
}));
const changed = vi.fn();
const texts = { label: "Obst", more: "Mehr", wrong: "Falsch", title: "Titel" };

function Fruit(props: { disabled?: boolean; error?: string; describedBy?: string }) {
  const [value, setValue] = useState("birne");
  return (
    <Select
      label={texts.label}
      name="fruit"
      value={value}
      options={fruits}
      onChange={(next) => {
        changed(next);
        setValue(next);
      }}
      {...props}
    />
  );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  changed.mockReset();
});

const box = () => screen.getByRole("combobox", { name: "Obst" });
const expanded = () => box().getAttribute("aria-expanded") === "true";
// jsdom hides every popover, so options are asked for with `hidden`.
const active = () => {
  const id = box().getAttribute("aria-activedescendant");
  return id ? document.getElementById(id)!.textContent : null;
};
/** Returns whether the key was left to others. */
const press = (key: string, more: object = {}) => fireEvent.keyDown(box(), { key, ...more });
const pause = () => act(() => void vi.advanceTimersByTime(TYPING_PAUSE + 1));
const type = (text: string) => [...text].forEach((letter) => press(letter));

describe("Select", () => {
  it("shows the value and sends it with the form", () => {
    const { container } = renderWithMessages(
      <form>
        <Fruit />
      </form>,
    );
    expect(box().textContent).toBe("Birne");
    expect(box().getAttribute("aria-haspopup")).toBe("listbox");
    expect(expanded()).toBe(false);
    expect(screen.queryAllByRole("option", { hidden: true })).toEqual([]);
    const data = () => new FormData(container.querySelector("form")!).get("fruit");
    expect(data()).toBe("birne");
    chooseOption(box(), "Kiwi");
    expect(data()).toBe("kiwi");
    expect(changed.mock.calls).toEqual([["kiwi"]]);
  });

  it.each([
    ["Enter", "Birne"],
    [" ", "Birne"],
    ["ArrowDown", "Birne"],
    ["ArrowUp", "Birne"],
    ["Home", "Apfel"],
    ["End", "Kiwi"],
  ])("opens with %j", (key, at) => {
    renderWithMessages(<Fruit />);
    expect(press(key)).toBe(false);
    expect(expanded()).toBe(true);
    expect(active()).toBe(at);
    const selected = screen.getAllByRole("option", { selected: true, hidden: true });
    expect(selected.map((option) => option.textContent)).toEqual(["Birne"]);
  });

  it("moves with the keys and stops at the ends", () => {
    renderWithMessages(<Fruit />);
    press("Enter");
    press("ArrowDown");
    expect(active()).toBe("Brombeere");
    press("End");
    press("ArrowDown");
    expect(active()).toBe("Kiwi");
    press("Home");
    press("ArrowUp");
    expect(active()).toBe("Apfel");
    press("PageDown");
    expect(active()).toBe("Kiwi");
    press("PageUp");
    expect(active()).toBe("Apfel");
    expect(changed).not.toHaveBeenCalled();
  });

  it.each([["Enter"], [" "], ["ArrowUp"]])("chooses with %j", (key) => {
    renderWithMessages(<Fruit />);
    press("End");
    press(key, { altKey: key === "ArrowUp" });
    expect(expanded()).toBe(false);
    expect(changed.mock.calls).toEqual([["kiwi"]]);
  });

  it("chooses with Tab and lets the focus move on", () => {
    renderWithMessages(<Fruit />);
    press("End");
    expect(press("Tab")).toBe(true);
    expect(expanded()).toBe(false);
    expect(changed).toHaveBeenCalledWith("kiwi");
  });

  it("closes with Escape without choosing, and leaves it to others when closed", () => {
    renderWithMessages(<Fruit />);
    expect(press("Escape")).toBe(true);
    press("End");
    expect(press("Escape")).toBe(false);
    expect(expanded()).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });

  it("jumps to what is typed, ignoring case and accents", () => {
    renderWithMessages(<Fruit />);
    type("BRO");
    expect(expanded()).toBe(true);
    expect(active()).toBe("Brombeere");
    pause();
    type("ec");
    expect(active()).toBe("Éclair");
    pause();
    type("k");
    expect(active()).toBe("Kiwi");
  });

  it("goes through the options with the same letter", () => {
    renderWithMessages(<Fruit />);
    type("e");
    expect(active()).toBe("Éclair");
    type("e");
    expect(active()).toBe("Erdbeere");
    type("e");
    expect(active()).toBe("Éclair");
  });

  it("opens and chooses with the mouse, and a click elsewhere chooses nothing", () => {
    renderWithMessages(<Fruit />);
    fireEvent.click(box());
    expect(document.activeElement).toBe(box());
    expect(expanded()).toBe(true);
    fireEvent.click(box());
    expect(expanded()).toBe(false);

    fireEvent.click(box());
    fireEvent.pointerDown(optionsOf(box())[0]!);
    expect(expanded()).toBe(true);
    expect(changed).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(expanded()).toBe(false);
    expect(changed).not.toHaveBeenCalled();

    fireEvent.click(box());
    fireEvent.click(optionsOf(box())[0]!);
    expect(changed.mock.calls).toEqual([["apfel"]]);
    expect(document.activeElement).toBe(box());
  });

  it("closes when the focus leaves it", () => {
    renderWithMessages(<Fruit />);
    fireEvent.click(box());
    fireEvent.blur(box());
    expect(expanded()).toBe(false);
  });

  it("only takes the focus on its label", () => {
    renderWithMessages(<Fruit />);
    fireEvent.click(screen.getByText("Obst"));
    expect(document.activeElement).toBe(box());
    expect(expanded()).toBe(false);
  });

  it("stays focusable but closed while disabled", () => {
    renderWithMessages(<Fruit disabled />);
    expect(box().getAttribute("aria-disabled")).toBe("true");
    expect(box().hasAttribute("disabled")).toBe(false);
    fireEvent.click(box());
    press("ArrowDown");
    type("k");
    expect(expanded()).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });

  it("names its error and its description", () => {
    renderWithMessages(
      <>
        <p id="more">{texts.more}</p>
        <Fruit error={texts.wrong} describedBy="more" />
      </>,
    );
    expect(box().getAttribute("aria-invalid")).toBe("true");
    const described = box()
      .getAttribute("aria-describedby")!
      .split(" ")
      .map((id) => document.getElementById(id)!.textContent);
    expect(described).toEqual(["Mehr", "Falsch"]);
  });

  it("keeps shortcuts from firing", () => {
    const plain: boolean[] = [];
    const listen = (event: KeyboardEvent) => plain.push(isPlainKeyPress(event));
    window.addEventListener("keydown", listen);
    renderWithMessages(<Fruit />);
    press("ArrowLeft");
    press("n");
    window.removeEventListener("keydown", listen);
    expect(plain).toEqual([false, false]);
  });

  it("closes only the list on Escape inside a dialog", () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    const closed = vi.fn();
    renderWithMessages(
      <Dialog open onClose={closed} title={texts.title}>
        <Fruit />
      </Dialog>,
    );
    fireEvent.click(box());
    press("Escape");
    expect(expanded()).toBe(false);
    expect(closed).not.toHaveBeenCalled();
    press("Escape");
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("is shown as a popover, below the trigger", () => {
    const show = vi.fn();
    const hide = vi.fn();
    Object.assign(HTMLElement.prototype, { showPopover: show, hidePopover: hide });
    try {
      const { unmount } = renderWithMessages(<Fruit />);
      fireEvent.click(box());
      const list = screen.getByRole("listbox", { hidden: true });
      expect(show).toHaveBeenCalledTimes(1);
      expect(list.style.getPropertyValue("top")).toBe("4px");
      expect(list.style.getPropertyValue("left")).toBe("8px");
      press("Escape");
      expect(hide).toHaveBeenCalledTimes(1);
      unmount();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
      Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
    }
  });
});
