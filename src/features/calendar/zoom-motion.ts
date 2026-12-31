// Moves the hours of one grid between sizes. It only sets `--hour` on the area
// that scrolls, over the height of its `data-zoom`, and keeps one time at its
// place. Nothing is rendered again meanwhile.
import { hourHeight } from "./zoom";

/** How long it takes to reach a step. */
export const SLIDE = 140;

const matches = (query: string) => window.matchMedia?.(query).matches;
/** As the styles have the heights of a desktop. */
const isWide = () => matches("(min-width: 48rem)") ?? true;

export function zoomMotion(element: HTMLElement) {
  /**
   * Measured once, when it starts. `time` stays at `y` below the top of the
   * area, and the axis starts `offset` below the top of the content.
   */
  let view: {
    hour: number;
    time: number;
    y: number;
    top: number;
    offset: number;
    /** As last set, to notice that the user has scrolled. */
    scrolled: number;
    wide: boolean;
  } | null = null;
  let frame = 0;
  let pending: { hour: number; y: number } | null = null;
  /** The height that a slide is on its way to. */
  let target: number | null = null;

  function apply(hour: number, y: number) {
    const now = view!;
    const scrolled = element.scrollTop;
    // The user wins: what is under the point now stays from here on.
    if (Math.abs(scrolled - now.scrolled) >= 1) now.time = (now.y + scrolled - now.offset) / now.hour;
    now.hour = hour;
    now.y = y;
    element.style.setProperty("--hour", `${hour}px`);
    element.scrollTop = now.offset + now.time * hour - y;
    // The browser does not scroll past the ends.
    now.scrolled = element.scrollTop;
  }

  function cancel() {
    cancelAnimationFrame(frame);
    frame = 0;
    pending = null;
    target = null;
  }

  function stop() {
    cancel();
    view = null;
    element.style.removeProperty("--hour");
  }

  function flush() {
    const next = pending;
    cancel();
    if (next) apply(next.hour, next.y);
  }

  return {
    /** Moving, or about to. */
    get busy() {
      return view !== null;
    },
    get hour() {
      return view!.hour;
    },
    get target() {
      return target;
    },
    /** Whether the heights are those of a desktop, as at the start. */
    get wide() {
      return view!.wide;
    },
    /** The window is now on the other side of the width where the heights change. */
    get outdated() {
      return view !== null && view.wide !== isWide();
    },
    /**
     * Holds the time at `clientY`, by default in the middle of what is seen.
     * False if the grid is hidden at this width.
     */
    anchor(clientY?: number) {
      flush();
      if (!element.clientHeight) return false;
      const hour = view?.hour ?? element.querySelector<HTMLElement>("[data-hour]")!.offsetHeight;
      if (!hour) return false;
      const top = element.getBoundingClientRect().top;
      const scrolled = element.scrollTop;
      const offset = element.querySelector("[data-axis]")!.getBoundingClientRect().top - top + scrolled;
      const covered = parseFloat(element.style.getPropertyValue("--covered")) || 0;
      const y =
        clientY === undefined ? covered + (element.clientHeight - covered) / 2 : clientY - top;
      const time = (y + scrolled - offset) / hour;
      view = { hour, time, y, top, offset, scrolled, wide: view?.wide ?? isWide() };
      return true;
    },
    /** To a height, with the held time at `clientY`, at most once a frame. */
    follow(hour: number, clientY?: number) {
      pending = { hour, y: clientY === undefined ? (pending?.y ?? view!.y) : clientY - view!.top };
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        flush();
      });
    },
    /** To the height of a step, after which the styles of the step hold again. */
    slide(step: number) {
      flush();
      if (!view) return;
      const from = view.hour;
      const to = hourHeight(step, view.wide);
      const still = matches("(prefers-reduced-motion: reduce)");
      // Before the step changes what the styles say.
      apply(still ? to : from, view.y);
      target = to;
      let start: number | undefined;
      const next = (time: number) => {
        // The first frame already moves.
        start ??= time - 16;
        const done = still ? 1 : Math.min((time - start) / SLIDE, 1);
        // By now the grid has the new step, so nothing jumps.
        if (done === 1 && (still || view!.hour === to)) return stop();
        apply(from + (to - from) * (1 - (1 - done) ** 2), view!.y);
        frame = requestAnimationFrame(next);
      };
      frame = requestAnimationFrame(next);
    },
    stop,
  };
}
