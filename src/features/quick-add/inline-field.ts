// The quick add field of the Today view, as others find it.

/** Marks the field. */
export const inlineFieldSelector = "[data-quick-inline]";

/** The field, if it is on screen. */
export function visibleInlineField(): HTMLInputElement | null {
  const field = document.querySelector<HTMLInputElement>(inlineFieldSelector);
  return field && (field.checkVisibility?.() ?? true) ? field : null;
}

/** Whether the user is at the field, or has text in it. */
export function inlineFieldBusy(): boolean {
  const field = visibleInlineField();
  return !!field && (field === document.activeElement || !!field.value.trim());
}
