// Left and right for before and after, `t` for today, and `d`, `w` and `m` for
// the views. The letters can be turned off together with that of quick add
// (WCAG 2.1.4).
import { useEffect, useEffectEvent } from "react";

import { isPlainKeyPress, useShortcut } from "@/features/quick-add/shortcut";
import type { PlainDate } from "@/lib/format";

import { stepDate } from "./address";
import type { Steps } from "./use-steps";

const viewKeys = { d: "day", w: "week", m: "month" } as const;

export function useShortcuts({ from, go }: Steps, today: PlainDate) {
  const letters = useShortcut();

  const press = useEffectEvent((event: KeyboardEvent) => {
    if (!isPlainKeyPress(event)) return;
    const { key } = event;
    const { view, date } = from();
    if (key === "ArrowLeft" || key === "ArrowRight") {
      // In a calendar that scrolls sideways, the arrows scroll.
      const area = event.target instanceof Element && event.target.closest("[data-scrolls]");
      if (area && area.scrollWidth > area.clientWidth) return;
      // Without a view, the width says which one is seen.
      const seen = view ?? (window.matchMedia("(min-width: 48rem)").matches ? "week" : "day");
      const direction = key === "ArrowLeft" ? -1 : 1;
      go({ view, date: stepDate(seen, date, direction) });
    } else if (letters && key === "t") {
      go({ view, date: today }, true);
    } else if (letters && key in viewKeys) {
      go({ view: viewKeys[key as keyof typeof viewKeys], date });
    } else return;
    event.preventDefault();
  });

  useEffect(() => {
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
}
