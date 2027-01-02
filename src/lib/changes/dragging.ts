// Whether something is being dragged, which new data would move or take away.
const attributes = ["data-dragging-entry", "data-dragging"];
const dragged = attributes.map((name) => `[${name}]`).join(",");

// An answer can come when the page is gone already, as at the end of a test.
export const isDragging = () => !!globalThis.document?.querySelector(dragged);

/** At once if nothing is dragged, else when the drag has ended. */
export function afterDrag(): Promise<void> {
  if (!isDragging()) return Promise.resolve();
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (isDragging()) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributeFilter: attributes,
    });
  });
}
