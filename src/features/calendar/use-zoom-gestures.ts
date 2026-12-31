// Zooming the time grid with the wheel, a trackpad or two fingers, and keeping
// the time under the pointer in place. Outside the grid, the browser zooms.
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { beforeZoom, zoomBy } from "./use-zoom";

/** How far the wheel turns for a step. A trackpad sends many small turns. */
const WHEEL_STEP = 40;
/** By how much the fingers move apart for a step. */
const PINCH_STEP = 1.35;

const pinchSteps = (ratio: number) => Math.round(Math.log(ratio) / Math.log(PINCH_STEP));

/** `area` is the element that scrolls. */
export function useZoomGestures(area: RefObject<HTMLDivElement | null>, zoom: number) {
  const shown = useRef(zoom);
  /** The time that stays at the height `y`, in hours from midnight. */
  const anchor = useRef<{ hours: number; y: number }>(null);

  const measure = () => {
    const element = area.current!;
    return {
      element,
      top: element.querySelector("[data-axis]")!.getBoundingClientRect().top,
      hour: element.querySelector<HTMLElement>("[data-hour]")!.offsetHeight,
    };
  };

  useEffect(
    () =>
      beforeZoom((at) => {
        const element = area.current!;
        // Hidden at this width.
        if (!element.clientHeight) return;
        const { top, hour } = measure();
        if (!hour) return;
        const covered = parseFloat(element.style.getPropertyValue("--covered")) || 0;
        const y =
          at ?? element.getBoundingClientRect().top + covered + (element.clientHeight - covered) / 2;
        anchor.current = { hours: (y - top) / hour, y };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useLayoutEffect(() => {
    shown.current = zoom;
    const kept = anchor.current;
    if (!kept) return;
    anchor.current = null;
    const { element, top, hour } = measure();
    element.scrollTop += top + kept.hours * hour - kept.y;
    // Only for a new size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);

  useEffect(() => {
    const element = area.current!;
    let turned = 0;
    let fingers: { distance: number; zoom: number } | null = null;
    /** Of the gesture events of Safari. */
    let gesture: number | null = null;

    function wheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      // In lines in some browsers.
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      if (Math.sign(delta) !== Math.sign(turned)) turned = 0;
      turned += delta;
      if (Math.abs(turned) < WHEEL_STEP) return;
      zoomBy(turned < 0 ? 1 : -1, shown.current, event.clientY);
      turned = 0;
    }

    function two(event: TouchEvent) {
      const [a, b] = event.touches;
      if (event.touches.length !== 2 || !a || !b) return null;
      if (![a, b].every((touch) => element.contains(touch.target as Node))) return null;
      return {
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        y: (a.clientY + b.clientY) / 2,
      };
    }
    function touchStart(event: TouchEvent) {
      const pair = two(event);
      fingers = pair?.distance ? { distance: pair.distance, zoom: shown.current } : null;
    }
    function touchMove(event: TouchEvent) {
      const pair = two(event);
      if (!fingers || !pair) return;
      if (event.cancelable) event.preventDefault();
      const target = fingers.zoom + pinchSteps(pair.distance / fingers.distance);
      zoomBy(target - shown.current, shown.current, pair.y);
    }
    function touchEnd(event: TouchEvent) {
      if (event.touches.length < 2) fingers = null;
    }

    // Safari has its own events for a pinch on a trackpad. On a phone they come
    // with the touches, which are handled above.
    type Gesture = Event & { scale: number; clientY?: number };
    function gestureStart(event: Event) {
      event.preventDefault();
      gesture = shown.current;
    }
    function gestureChange(event: Event) {
      event.preventDefault();
      const { scale, clientY } = event as Gesture;
      if (gesture === null || fingers || !scale) return;
      zoomBy(gesture + pinchSteps(scale) - shown.current, shown.current, clientY);
    }
    const gestureEnd = () => {
      gesture = null;
    };

    const active = { passive: false };
    element.addEventListener("wheel", wheel, active);
    element.addEventListener("touchstart", touchStart, { passive: true });
    element.addEventListener("touchmove", touchMove, active);
    element.addEventListener("touchend", touchEnd);
    element.addEventListener("touchcancel", touchEnd);
    element.addEventListener("gesturestart", gestureStart, active);
    element.addEventListener("gesturechange", gestureChange, active);
    element.addEventListener("gestureend", gestureEnd);
    return () => {
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("touchstart", touchStart);
      element.removeEventListener("touchmove", touchMove);
      element.removeEventListener("touchend", touchEnd);
      element.removeEventListener("touchcancel", touchEnd);
      element.removeEventListener("gesturestart", gestureStart);
      element.removeEventListener("gesturechange", gestureChange);
      element.removeEventListener("gestureend", gestureEnd);
    };
  }, [area]);
}
