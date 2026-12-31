"use client";

import { useEffect } from "react";

import { discardUnsaved } from "@/lib/changes/unsaved";

// In the storage of the tab, which every earlier page of it can still read.
const key = "daymo-logged-out";

function read(): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Call when a logout is sent. */
export function markLogout(): void {
  try {
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    // Without storage, `Clear-Site-Data` is all there is.
  }
}

/**
 * Reloads a page that comes back from the back/forward cache after a logout, for
 * browsers that ignore `Clear-Site-Data`.
 */
export function ReloadAfterLogout() {
  useEffect(() => {
    const atLoad = read();
    const check = (event: PageTransitionEvent) => {
      if (!event.persisted || read() === atLoad) return;
      // Nothing of it shows while it loads, and nothing keeps it.
      document.body.hidden = true;
      discardUnsaved();
      location.reload();
    };
    window.addEventListener("pageshow", check);
    return () => window.removeEventListener("pageshow", check);
  }, []);

  return null;
}
