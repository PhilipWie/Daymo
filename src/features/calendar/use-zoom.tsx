"use client";

// The size of the hours, which the header changes and the grid and dragging
// use. The server reads it from a cookie, one for each device.
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";

import { request } from "@/lib/request";

import { defaultZoom, maxZoom, minZoom } from "./zoom";

/** How long a size has to stay until it is saved. */
export const SAVE_AFTER = 500;

const Initial = createContext(defaultZoom);

/**
 * Set by the user since the page was loaded. It counts more than what the server
 * rendered, which the router may have kept from before.
 */
let chosen: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const anchors = new Set<(y?: number) => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function ZoomProvider({ initial, children }: { initial: number; children: ReactNode }) {
  return <Initial value={initial}>{children}</Initial>;
}

export function useZoom(): number {
  const initial = useContext(Initial);
  return useSyncExternalStore(
    subscribe,
    () => chosen ?? initial,
    () => initial,
  );
}

/** Called before the size changes, to remember what has to stay in place. */
export function beforeZoom(anchor: (y?: number) => void) {
  anchors.add(anchor);
  return () => {
    anchors.delete(anchor);
  };
}

/** A failed write is no matter: the next change writes again. */
function save(zoom: number) {
  void request("/api/calendar/zoom", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ zoom }),
    keepalive: true,
  });
}

/**
 * Changes the size by some steps. `y` is the point of the window whose time
 * stays in place, by default the middle of the grid.
 */
export function zoomBy(steps: number, shown: number, y?: number) {
  // Not under something that is being dragged.
  if (document.documentElement.hasAttribute("data-dragging-entry")) return;
  const present = chosen ?? shown;
  const next = Math.min(Math.max(present + steps, minZoom), maxZoom);
  if (next === present) return;
  anchors.forEach((anchor) => anchor(y));
  chosen = next;
  listeners.forEach((listener) => listener());
  clearTimeout(timer);
  timer = setTimeout(save, SAVE_AFTER, next);
}

/** For tests, which share the module. */
export function resetZoom() {
  chosen = undefined;
  clearTimeout(timer);
}
