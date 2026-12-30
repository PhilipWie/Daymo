import { useEffect, useState } from "react";

/**
 * The content of a live region. Screen readers only report changes of a region that is
 * already there, so the text appears a moment after the region. It is cleared and filled
 * again when `id` or `place` changes, so that the same text is announced again.
 */
export function useAnnouncement(text: string, id: unknown, place?: unknown): string {
  const [ready, setReady] = useState<readonly [unknown, unknown]>();

  useEffect(() => {
    const timer = setTimeout(() => setReady([id, place]), 100);
    return () => clearTimeout(timer);
  }, [id, place]);

  return ready && ready[0] === id && ready[1] === place ? text : "";
}
