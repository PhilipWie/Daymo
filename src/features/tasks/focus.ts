// Where the focus goes before the element that has it leaves the page.

/**
 * To the entry of a list next to the one around `control`, else to the first
 * element on the page that matches `otherwise`.
 */
export function focusBeside(control: HTMLElement, otherwise: string) {
  const entry = control.closest("li");
  const beside = entry?.nextElementSibling ?? entry?.previousElementSibling;
  const target =
    beside?.querySelector<HTMLElement>("button") ??
    (control.closest("dialog") ?? document).querySelector<HTMLElement>(otherwise);
  target?.focus();
}
