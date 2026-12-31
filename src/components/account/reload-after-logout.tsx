"use client";

import { useEffect } from "react";

// In the storage of the tab, which every earlier page of it can still read.
const key = "daymo-logged-out";

/** Call when a logout is sent. */
export function markLogout(): void {
  sessionStorage.setItem(key, String(Date.now()));
}

/**
 * Reloads a page that comes back from the back/forward cache after a logout, for
 * browsers that ignore `Clear-Site-Data`.
 */
export function ReloadAfterLogout() {
  useEffect(() => {
    const atLoad = sessionStorage.getItem(key);
    const check = (event: PageTransitionEvent) => {
      if (!event.persisted || sessionStorage.getItem(key) === atLoad) return;
      // Nothing of it shows, also if a warning about unsaved changes keeps it.
      document.body.hidden = true;
      location.reload();
    };
    window.addEventListener("pageshow", check);
    return () => window.removeEventListener("pageshow", check);
  }, []);

  return null;
}
