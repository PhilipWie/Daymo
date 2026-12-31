// The next dates of a rule, from the server.
import { useEffect, useState } from "react";

import { ABORT_AFTER, endingAfter, request } from "@/lib/request";

export type NextDates = "loading" | "failed" | string[];

/** Long enough that typing a number asks once. */
const DELAY = 250;

/** Null without a query, which is when there is nothing to show. */
export function useNextDates(query: string | null): NextDates | null {
  const [answer, setAnswer] = useState<{ query: string; dates: NextDates }>();
  useEffect(() => {
    if (query === null) return;
    const leave = new AbortController();
    const timer = setTimeout(async () => {
      const reply = await request<{ dates: string[] }>(`/api/tasks/preview?${query}`, {
        cache: "no-store",
        signal: endingAfter(ABORT_AFTER, leave.signal),
      });
      if (leave.signal.aborted) return;
      setAnswer({ query, dates: "status" in reply ? "failed" : reply.dates });
    }, DELAY);
    return () => {
      clearTimeout(timer);
      leave.abort();
    };
  }, [query]);
  if (query === null) return null;
  return answer?.query === query ? answer.dates : "loading";
}
