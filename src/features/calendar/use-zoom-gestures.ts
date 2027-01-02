// Zooming the time grid with the wheel, a trackpad or two fingers. The hours
// follow the movement, and then settle on a step. The time under the pointer
// stays in place. Outside the grid, the browser zooms. Without Ctrl, the wheel
// scrolls the grid, and never the page where the grid says so.
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { beforeZoom, presentZoom, zoomBy, zoomTo } from "./use-zoom";
import { hourHeight, maxZoom, minZoom, nearestZoom } from "./zoom";
import { zoomMotion } from "./zoom-motion";

/** From this turn on it is a notch of a mouse wheel, which is a whole step. */
const NOTCH = 40;
/** How much a small turn changes the height, as a trackpad reports a pinch. */
const PER_PIXEL = 0.01;
/**
 * A turn of the wheel by this much is meant, and moves at least one step: a slow
 * notch of a mouse is only about 4 px on a Mac, and would slide back each time.
 */
const MEANT = 3;
/** A wheel or trackpad has no end of its own: it is over after this pause. */
export const QUIET = 150;

/** Whether the wheel would still move it in this direction. */
const canScroll = (element: Element, down: boolean) =>
  down ? element.scrollTop + element.clientHeight < element.scrollHeight - 1 : element.scrollTop > 0;

/** `area` is the element that scrolls. */
export function useZoomGestures(area: RefObject<HTMLDivElement | null>, zoom: number) {
  const shown = useRef(zoom);
  useLayoutEffect(() => {
    shown.current = zoom;
  }, [zoom]);

  useEffect(() => {
    const element = area.current!;
    const motion = zoomMotion(element);
    /** What moves the hours right now. Nothing is saved until it ends. */
    let live: "wheel" | "touch" | "gesture" | null = null;
    /** The height that the gesture asks for, which the next frame shows. */
    let wanted = 0;
    /** The height before the wheel turned, or null if it only turns on after a step. */
    let before: number | null = null;
    let quiet: ReturnType<typeof setTimeout> | undefined;

    function begin(source: NonNullable<typeof live>, y?: number) {
      // Not under something that is being dragged.
      if (document.documentElement.hasAttribute("data-dragging-entry")) return false;
      const target = motion.target;
      if (!motion.anchor(y)) return false;
      live = source;
      // A wheel that turns on during a slide goes on from the step asked for,
      // or a notch could be lost. Fingers take the hours from where they are.
      wanted = (source === "wheel" && target) || motion.hour;
      before = source === "wheel" && target === null ? wanted : null;
      return true;
    }

    function move(height: number, y?: number) {
      const lowest = hourHeight(minZoom, motion.wide);
      wanted = Math.min(Math.max(height, lowest), hourHeight(maxZoom, motion.wide));
      motion.follow(wanted, y);
    }

    function end() {
      live = null;
      clearTimeout(quiet);
    }

    /** The step that the gesture leads to. */
    function settled() {
      const nearest = nearestZoom(wanted, motion.wide);
      const present = presentZoom(shown.current);
      if (before === null || nearest !== present) return nearest;
      const turned = Math.log(wanted / before) / PER_PIXEL;
      if (Math.abs(turned) < MEANT) return present;
      return Math.min(Math.max(present + Math.sign(turned), minZoom), maxZoom);
    }

    function settle() {
      if (!live) return;
      end();
      const step = settled();
      // Saving it moves the hours there, unless it is the size as before.
      if (!zoomTo(step, shown.current)) motion.slide(presentZoom(shown.current));
    }

    const forget = beforeZoom((next, y) => {
      end();
      // A press goes on from where a slide is.
      // Hidden at this width.
      if ((y !== undefined || !motion.busy) && !motion.anchor(y)) return motion.stop();
      motion.slide(next);
    });

    function wheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return keep(event);
      event.preventDefault();
      // In lines in some browsers.
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      if (!delta || document.documentElement.hasAttribute("data-dragging-entry")) return;
      if (!live && (event.deltaMode === 1 || Math.abs(delta) >= NOTCH)) {
        zoomBy(delta < 0 ? 1 : -1, shown.current, event.clientY);
        return;
      }
      if (!live && !begin("wheel", event.clientY)) return;
      if (live !== "wheel") return;
      // A notch in the middle of small turns is one step too, not several.
      const turn = Math.min(Math.max(delta, -NOTCH), NOTCH);
      move(wanted * Math.exp(-turn * PER_PIXEL), event.clientY);
      clearTimeout(quiet);
      quiet = setTimeout(settle, QUIET);
    }

    /**
     * Where the grid cannot scroll any further, the page would. CSS stops that
     * only with a mouse alone, and not in every browser if all hours fit. Only
     * up and down: sideways is for the week and for going back.
     */
    function keep(event: WheelEvent) {
      if (!element.hasAttribute("data-keeps-wheel")) return;
      const { deltaX, deltaY, shiftKey, target } = event;
      if (shiftKey || Math.abs(deltaY) <= Math.abs(deltaX)) return;
      // The list above the axis of a day scrolls first.
      const list = (target as Element).closest("[data-above]");
      if ((list && canScroll(list, deltaY > 0)) || canScroll(element, deltaY > 0)) return;
      event.preventDefault();
    }

    /** The two fingers of a pinch, and the height when it started to move. */
    let fingers: { distance: number; y: number; hour: number | null } | null = null;
    /** The targets of the two fingers, which are listened to. */
    let touched: EventTarget[] = [];

    function two(event: TouchEvent) {
      const [a, b] = event.touches;
      if (event.touches.length !== 2 || !a || !b) return null;
      return {
        targets: [a.target, b.target],
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        y: (a.clientY + b.clientY) / 2,
      };
    }
    // The zoom can take away what is under a finger. Its events then no longer
    // reach the grid, so they are followed at the targets themselves.
    function follow(targets: EventTarget[]) {
      for (const target of touched) {
        target.removeEventListener("touchmove", touchMove);
        target.removeEventListener("touchend", touchEnd);
        target.removeEventListener("touchcancel", touchEnd);
      }
      touched = targets;
      for (const target of touched) {
        target.addEventListener("touchmove", touchMove, { passive: false });
        target.addEventListener("touchend", touchEnd);
        target.addEventListener("touchcancel", touchEnd);
      }
    }
    function release() {
      fingers = null;
      follow([]);
    }
    function touchStart(event: TouchEvent) {
      // A third finger ends the pinch.
      if (live === "touch") settle();
      release();
      const pair = two(event);
      // Only at the start: later, a target may be gone.
      if (!pair?.distance || !pair.targets.every((target) => element.contains(target as Node))) return;
      fingers = { distance: pair.distance, y: pair.y, hour: null };
      follow(pair.targets);
    }
    function touchMove(event: Event) {
      const pair = two(event as TouchEvent);
      if (!fingers || !pair) return;
      if (event.cancelable) event.preventDefault();
      if (fingers.hour === null) {
        if (pair.distance === fingers.distance && pair.y === fingers.y) return;
        if (!begin("touch", fingers.y)) return;
        fingers.hour = wanted;
      }
      if (live === "touch") move((fingers.hour * pair.distance) / fingers.distance, pair.y);
    }
    function touchEnd(event: Event) {
      if ((event as TouchEvent).touches.length >= 2) return;
      release();
      if (live === "touch") settle();
    }
    // Safari on iOS only lets a listener stop the scrolling that is added during
    // a gesture if there was one that is not passive before the touch began.
    const nothing = () => {};

    // Safari has its own events for a pinch on a trackpad. On a phone they come
    // with the touches, which are handled above.
    type Gesture = Event & { scale: number; clientY?: number };
    /** The height when such a pinch started to move. */
    let pinched: number | null = null;
    function gestureStart(event: Event) {
      event.preventDefault();
      pinched = null;
    }
    function gestureChange(event: Event) {
      event.preventDefault();
      const { scale, clientY } = event as Gesture;
      if (fingers || !scale) return;
      if (pinched === null) {
        if (live || !begin("gesture", clientY)) return;
        pinched = wanted;
      }
      if (live === "gesture") move(pinched * scale, clientY);
    }
    function gestureEnd() {
      pinched = null;
      if (live === "gesture") settle();
    }

    function resized() {
      if (!motion.outdated) return;
      settle();
      motion.stop();
    }

    const active = { passive: false };
    element.addEventListener("wheel", wheel, active);
    element.addEventListener("touchstart", touchStart, { passive: true });
    element.addEventListener("touchmove", nothing, active);
    element.addEventListener("gesturestart", gestureStart, active);
    element.addEventListener("gesturechange", gestureChange, active);
    element.addEventListener("gestureend", gestureEnd);
    window.addEventListener("resize", resized);
    return () => {
      forget();
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("touchstart", touchStart);
      element.removeEventListener("touchmove", nothing);
      release();
      element.removeEventListener("gesturestart", gestureStart);
      element.removeEventListener("gesturechange", gestureChange);
      element.removeEventListener("gestureend", gestureEnd);
      window.removeEventListener("resize", resized);
      // A gesture that is cut off keeps its size.
      if (live) zoomTo(settled(), shown.current);
      end();
      motion.stop();
    };
  }, [area]);
}
