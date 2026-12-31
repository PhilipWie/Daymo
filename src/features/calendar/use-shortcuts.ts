// Left and right for before and after, `t` for today, and `d`, `w` and `m` for
// the views. The letters can be turned off together with that of quick add
// (WCAG 2.1.4).
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent } from "react";

import { isPlainKeyPress, useShortcut } from "@/features/quick-add/shortcut";
import type { PlainDate } from "@/lib/format";

import { calendarAddress, stepDate } from "./address";
import type { Steps } from "./use-steps";

const viewKeys = { d: "day", w: "week", m: "month" } as const;

export function useShortcuts({ from, go }: Steps, today: PlainDate) {
  const router = useRouter();
  const letters = useShortcut();

  const press = useEffectEvent((event: KeyboardEvent) => {
    if (!isPlainKeyPress(event)) return;
    const { key } = event;
    const { view, date } = from;
    let address: string;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      // In a calendar that scrolls sideways, the arrows scroll.
      const area = event.target instanceof Element && event.target.closest("[data-scrolls]");
      if (area && area.scrollWidth > area.clientWidth) return;
      // Without a view, the width says which one is seen.
      const seen = view ?? (window.matchMedia("(min-width: 48rem)").matches ? "week" : "day");
      const direction = key === "ArrowLeft" ? -1 : 1;
      const to = { view, date: stepDate(seen, date, direction) };
      address = calendarAddress(to);
      go(to);
    } else if (letters && key === "t") {
      address = calendarAddress({ view });
      go({ view, date: today });
    } else if (letters && key in viewKeys) {
      const to = { view: viewKeys[key as keyof typeof viewKeys], date };
      address = calendarAddress(to);
      go(to);
    } else return;
    event.preventDefault();
    router.push(address);
  });

  useEffect(() => {
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
}
