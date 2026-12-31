// The quick add field at the top of the tasks page, as others find it.

/** Marks the field. */
export const inlineFieldSelector = "[data-quick-inline]";

/** The field, if it is on screen: phones do not show it. */
export function visibleInlineField(): HTMLInputElement | null {
  const field = document.querySelector<HTMLInputElement>(inlineFieldSelector);
  return field && (field.checkVisibility?.() ?? true) ? field : null;
}

/** Whether the user is at the field, or has text in it. */
export function inlineFieldBusy(): boolean {
  const field = visibleInlineField();
  return !!field && (field === document.activeElement || !!field.value.trim());
}
