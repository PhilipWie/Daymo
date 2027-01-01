"use client";

// The view and the date as the address of the browser has them now. The page was
// rendered for one address, and steps change it without asking the server.
import { useSearchParams } from "next/navigation";

import { parseAddress } from "./address";
import { CalendarView } from "./calendar-view";
import type { CalendarSnapshot } from "./types";

type Props = { snapshot: CalendarSnapshot; now: number };

export function CalendarScreen({ snapshot, now }: Props) {
  // Without a date that can be used, it means today, which the view knows.
  const address = parseAddress(useSearchParams(), "");
  return (
    <CalendarView snapshot={snapshot} address={address} followsToday={!address.date} now={now} />
  );
}
