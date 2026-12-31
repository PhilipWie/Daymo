// The key that opens quick add. It is a single character, so it can be turned
// off (WCAG 2.1.4). The choice stays in this browser.
import { useSyncExternalStore } from "react";

export const shortcutKey = "n";
const storageKey = "daymo-quick-add-shortcut";

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function read(): boolean {
  try {
    return localStorage.getItem(storageKey) !== "off";
  } catch {
    return true;
  }
}

export function setShortcut(on: boolean) {
  try {
    if (on) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, "off");
  } catch {
    // Without storage it stays on.
  }
  listeners.forEach((listener) => listener());
}

export const useShortcut = () => useSyncExternalStore(subscribe, read, () => true);

/**
 * Whether this key press can be a shortcut: without modifiers, not while typing
 * or choosing something, and not with a dialog open.
 */
export function isPlainKeyPress(event: KeyboardEvent, allowed = { shift: false }): boolean {
  const { ctrlKey, metaKey, altKey, shiftKey, repeat, isComposing, defaultPrevented } = event;
  if (ctrlKey || metaKey || altKey || (shiftKey && !allowed.shift)) return false;
  if (repeat || isComposing || defaultPrevented) return false;
  const target = event.target instanceof Element ? event.target : null;
  // Where the key types or chooses something.
  const fields =
    'input, textarea, select, [role="combobox"], [contenteditable]:not([contenteditable="false"])';
  if (target?.closest(fields)) {
    return false;
  }
  return !document.querySelector("dialog[open]");
}

/** Whether this key press asks for quick add and nothing else. */
export const isShortcut = (event: KeyboardEvent) =>
  event.key === shortcutKey && isPlainKeyPress(event);
