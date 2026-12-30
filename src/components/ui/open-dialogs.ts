// The open modal dialogs. Everything outside the last one is inert and behind its
// backdrop, so what has to stay usable, such as a notification, is rendered inside it.
let dialogs: readonly HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

function update(next: readonly HTMLDialogElement[]) {
  dialogs = next;
  listeners.forEach((listener) => listener());
}

/** Returns a function that removes the dialog again. */
export function addOpenDialog(dialog: HTMLDialogElement): () => void {
  update([...dialogs, dialog]);
  return () => update(dialogs.filter((other) => other !== dialog));
}

export function subscribeToDialogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The element to render into, so that it is not covered. */
export function topLayer(): HTMLElement {
  return dialogs.at(-1) ?? document.body;
}
