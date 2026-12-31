"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { subscribeToDialogs, topLayer } from "./open-dialogs";
import { useAnnouncement } from "./use-announcement";

/** Long enough to be read out, and too short to be read again with the next dialog. */
const KEPT = 5000;

/**
 * Tells screen readers what happened. A modal dialog makes everything outside it
 * inert, so the region is inside the open one. A new `id` is a new message, even
 * with the same text.
 */
export function LiveRegion({ text, id }: { text: string; id: unknown }) {
  const target = useSyncExternalStore(subscribeToDialogs, topLayer, () => null);
  const [over, setOver] = useState<unknown>();
  const announcement = useAnnouncement(over === id ? "" : text, id, target);

  useEffect(() => {
    const timer = setTimeout(() => setOver(id), KEPT);
    return () => clearTimeout(timer);
  }, [id]);

  if (!target) return null;
  return createPortal(
    <p role="status" className="sr-only">
      {announcement}
    </p>,
    target,
  );
}
