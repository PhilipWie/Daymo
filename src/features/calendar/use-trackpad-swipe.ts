// The swipe of `trackpad.ts` over the days of a wide screen. Phones have
// `use-swipe.ts`, and zooming is in `use-zoom-gestures.ts`.
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import { isDragging } from "@/lib/changes/dragging";

import { wheelSwipe, type Gesture } from "./trackpad";

/** In pixels. Some browsers count lines. */
const LINE = 16;

/** Whether what is under the pointer, or the page, can still scroll this way. */
function canScroll(target: EventTarget | null, right: boolean): boolean {
  // Enlarged with two fingers, the page moves.
  if ((window.visualViewport?.scale ?? 1) > 1.01) return true;
  const area = target instanceof Element ? target.closest("[data-scrolls]") : null;
  if (!area) return false;
  return right
    ? area.scrollLeft + area.clientWidth < area.scrollWidth - 1
    : area.scrollLeft > 0;
}

/** Returns the ref of the area. */
export function useTrackpadSwipe(onSwipe: (direction: -1 | 1) => void) {
  const [area, setArea] = useState<HTMLElement | null>(null);
  const gesture = useRef<Gesture>(null);
  const swiped = useEffectEvent(onSwipe);

  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!window.matchMedia?.("(min-width: 48rem)").matches || isDragging()) return;
    const factor = event.deltaMode === 1 ? LINE : 1;
    const dx = event.deltaX * factor;
    const heard = wheelSwipe(gesture.current, {
      time: event.timeStamp,
      dx,
      dy: event.deltaY * factor,
      modified: event.ctrlKey || event.metaKey || event.shiftKey,
      scrolls: dx !== 0 && canScroll(event.target, dx > 0),
    });
    gesture.current = heard.gesture;
    if (heard.take) event.preventDefault();
    if (heard.step) swiped(heard.step);
  });

  useEffect(() => {
    if (!area) return;
    const heard = (event: WheelEvent) => wheel(event);
    // Not passive, as it has to stop the browser from going back.
    area.addEventListener("wheel", heard, { passive: false });
    return () => area.removeEventListener("wheel", heard);
  }, [area]);

  return useCallback((element: HTMLElement | null) => setArea(element), []);
}
