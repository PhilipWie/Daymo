// A swipe to the side on a phone, with one finger. It only listens: `touch-action`
// keeps the browser from taking the movement, so no listener has to stop it.
import { useEffect, useEffectEvent, useLayoutEffect, type RefObject } from "react";

import { LATE_CLICK, swallowClick } from "@/lib/pointer-drag";

import { endSwipe, moveSwipe, startSwipe, type Swipe, type Touched } from "./swipe";

/** The area can move sideways, or the page can, as it is enlarged with two fingers. */
const scrollsSideways = (element: Element) =>
  element.scrollWidth > element.clientWidth || (window.visualViewport?.scale ?? 1) > 1.01;

/**
 * On `area`, below `md`. While the area has nothing to scroll sideways, it has
 * `data-swipes`, for the styles that set `touch-action`.
 */
export function useSwipe(
  area: RefObject<HTMLElement | null>,
  onSwipe: ((direction: -1 | 1) => void) | undefined,
) {
  const swipes = !!onSwipe;
  const swiped = useEffectEvent((direction: -1 | 1) => onSwipe?.(direction));

  const mark = useEffectEvent(() => {
    const element = area.current;
    element?.toggleAttribute("data-swipes", swipes && !scrollsSideways(element));
  });
  // After each render, as entries can make it wider, and when the width changes.
  useLayoutEffect(() => mark());
  useEffect(() => {
    const page = window.visualViewport;
    window.addEventListener("resize", mark);
    page?.addEventListener("resize", mark);
    return () => {
      window.removeEventListener("resize", mark);
      page?.removeEventListener("resize", mark);
    };
  }, []);

  useEffect(() => {
    const element = area.current;
    if (!element || !swipes) return;
    let swipe: Swipe | null = null;

    function touched(event: TouchEvent): Touched | null {
      const touch = event.changedTouches?.[0];
      if (!touch) return null;
      return {
        fingers: event.touches.length,
        x: touch.clientX,
        y: touch.clientY,
        time: event.timeStamp,
        dragging: document.documentElement.hasAttribute("data-dragging-entry"),
      };
    }
    function start(event: TouchEvent) {
      const wide = window.matchMedia?.("(min-width: 48rem)").matches;
      const first = touched(event);
      swipe = wide || !first
        ? null
        : startSwipe(first, {
            width: window.innerWidth,
            scrolls: scrollsSideways(element!),
          });
    }
    // Also a second finger beside the area.
    function another(event: TouchEvent) {
      if (event.touches.length > 1) swipe = null;
    }
    function move(event: TouchEvent) {
      const next = touched(event);
      swipe = next && moveSwipe(swipe, next);
    }
    function end(event: TouchEvent) {
      const last = touched(event);
      const direction = last ? endSwipe(swipe, last) : 0;
      // The release is also a click, which must not open or create anything.
      if (swipe?.sideways) swallowClick(LATE_CLICK);
      swipe = null;
      if (direction) swiped(direction);
    }
    const cancel = () => {
      swipe = null;
    };

    const passive = { passive: true };
    window.addEventListener("touchstart", another, passive);
    element.addEventListener("touchstart", start, passive);
    element.addEventListener("touchmove", move, passive);
    element.addEventListener("touchend", end, passive);
    element.addEventListener("touchcancel", cancel, passive);
    return () => {
      window.removeEventListener("touchstart", another);
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
      element.removeEventListener("touchend", end);
      element.removeEventListener("touchcancel", cancel);
    };
  }, [area, swipes]);
}
