// Where the focus goes before the element that has it leaves the page.

/** Focuses the first match that takes the focus, which a hidden one does not. */
export function focusFirst(root: ParentNode, selector: string): boolean {
  for (const target of root.querySelectorAll<HTMLElement>(selector)) {
    target.focus();
    if (document.activeElement === target) return true;
  }
  return false;
}

/** What every list keeps: its button to add, or the chosen filter. */
export const lastResort = "[data-add], [data-home]";

/** The title that opens the lists, as the last place of all. */
export const titleButton = "[data-lists-title]";

/**
 * To the entry of a list next to the one around `control`, else to the first
 * element on the page that matches `otherwise`.
 */
export function focusBeside(control: HTMLElement, otherwise: string) {
  const entry = control.closest("li");
  const beside = entry?.nextElementSibling ?? entry?.previousElementSibling;
  const next = beside?.querySelector<HTMLElement>("button");
  if (next) return next.focus();
  if (!focusFirst(control.closest("dialog, [data-task-panel]") ?? document, otherwise)) {
    focusFirst(document, titleButton);
  }
}
