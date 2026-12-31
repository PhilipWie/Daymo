// The request of the browser to read `/api/history`. It never throws.
import { endingAfter, request, type Failure } from "@/lib/request";

import type { HistorySnapshot } from "./types";

export function loadHistory(pages: number, timeout: number): Promise<HistorySnapshot | Failure> {
  const init = { cache: "no-store" as const, signal: endingAfter(timeout) };
  return request<HistorySnapshot>(`/api/history?pages=${pages}`, init);
}
