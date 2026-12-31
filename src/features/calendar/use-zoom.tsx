"use client";

// The size of the hours, which the header changes and the grid and dragging
// use. The server reads it from a cookie, one for each device.
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";

import { preferenceCookieMaxAge } from "@/lib/app";
import { request } from "@/lib/request";

import { defaultZoom, maxZoom, minZoom, zoomCookieName, zoomSchema } from "./zoom";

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
const anchors = new Set<(next: number, y?: number) => void>();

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

/** Called before the size changes, to keep a place and to move to the new size. */
export function beforeZoom(anchor: (next: number, y?: number) => void) {
  anchors.add(anchor);
  return () => {
    anchors.delete(anchor);
  };
}

/**
 * At once, so that a reload keeps the size. As `setPreferenceCookie` sets it.
 * The server sets it again, as Safari shortens cookies that scripts set.
 */
function remember(zoom: number) {
  const step = zoomSchema.parse(zoom);
  document.cookie = `${zoomCookieName}=${step}; Path=/; Max-Age=${preferenceCookieMaxAge}; SameSite=Lax`;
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

/** The size asked for, which the grid may not show yet. */
export const presentZoom = (shown: number) => chosen ?? shown;

/**
 * Changes the size by some steps and says whether it did. `y` is the point of the window whose time
 * stays in place, by default the middle of the grid.
 */
export function zoomBy(steps: number, shown: number, y?: number) {
  // Not under something that is being dragged.
  if (document.documentElement.hasAttribute("data-dragging-entry")) return false;
  const present = presentZoom(shown);
  const next = Math.min(Math.max(present + steps, minZoom), maxZoom);
  if (next === present) return false;
  anchors.forEach((anchor) => anchor(next, y));
  chosen = next;
  remember(next);
  listeners.forEach((listener) => listener());
  clearTimeout(timer);
  timer = setTimeout(save, SAVE_AFTER, next);
  return true;
}

/** Like `zoomBy`, to a step. Asking twice before the grid is drawn again is safe. */
export function zoomTo(step: number, shown: number, y?: number) {
  return zoomBy(step - presentZoom(shown), shown, y);
}

/** For tests, which share the module. */
export function resetZoom() {
  chosen = undefined;
  clearTimeout(timer);
}
