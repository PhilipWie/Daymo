import { fireEvent } from "@testing-library/react";

/** The options of a list, which has to be open. */
export function optionsOf(trigger: HTMLElement): HTMLElement[] {
  const list = document.getElementById(trigger.getAttribute("aria-controls")!)!;
  return [...list.querySelectorAll<HTMLElement>('[role="option"]')];
}

/** Chooses in a list of the app by the text of an option, as with a click. */
export function chooseOption(trigger: HTMLElement, label: string) {
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
  const option = optionsOf(trigger).find((found) => found.textContent === label);
  if (!option) throw new Error(`No option "${label}"`);
  fireEvent.click(option);
}
