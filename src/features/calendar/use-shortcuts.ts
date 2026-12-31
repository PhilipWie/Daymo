// Left and right for before and after, `t` for today, and `d`, `w` and `m` for
// the views. The letters can be turned off together with that of quick add
// (WCAG 2.1.4).
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent } from "react";

import { isPlainKeyPress, useShortcut } from "@/features/quick-add/shortcut";

import { calendarAddress, stepDate, type CalendarAddress } from "./address";

const viewKeys = { d: "day", w: "week", m: "month" } as const;

export function useShortcuts({ view, date }: CalendarAddress) {
  const router = useRouter();
  const letters = useShortcut();

  const press = useEffectEvent((event: KeyboardEvent) => {
    if (!isPlainKeyPress(event)) return;
    const { key } = event;
    let address: string;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      // In a calendar that scrolls sideways, the arrows scroll.
      const area = event.target instanceof Element && event.target.closest("[data-scrolls]");
      if (area && area.scrollWidth > area.clientWidth) return;
      // Without a view, the width says which one is seen.
      const seen = view ?? (window.matchMedia("(min-width: 48rem)").matches ? "week" : "day");
      const direction = key === "ArrowLeft" ? -1 : 1;
      address = calendarAddress({ view, date: stepDate(seen, date, direction) });
    } else if (letters && key === "t") {
      address = calendarAddress({ view });
    } else if (letters && key in viewKeys) {
      address = calendarAddress({ view: viewKeys[key as keyof typeof viewKeys], date });
    } else return;
    event.preventDefault();
    router.push(address);
  });

  useEffect(() => {
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
}
