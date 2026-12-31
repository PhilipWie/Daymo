import { useEffect, useState } from "react";

import { retryUntilDone } from "./send-queue";

/**
 * For loading a state until the server answers, after a change with an unknown
 * outcome. `attempt` returns true when there is nothing more to try. Only the
 * first one that is passed is used.
 */
export function useReload(attempt: () => Promise<boolean>) {
  const [reload] = useState(() => retryUntilDone(attempt));
  // Ends a pause between two attempts.
  useEffect(() => {
    const online = () => void reload();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [reload]);
  return reload;
}
