// Whether a touch is a swipe to the side. Plain logic, which `use-swipe.ts` feeds.

/** Where the system has its own gesture, back or forward. */
export const EDGE = 24;
/** After this much movement, the direction is decided, once. */
export const DECIDE = 10;
/** How far a swipe goes, and from this speed in px per ms only a third of it. */
export const DISTANCE = 50;
const FAST = 0.5;
/** How much more to the side than up or down. */
const SIDEWAYS = 1.5;

export type Swipe = { x: number; y: number; time: number; sideways: boolean };

export type Touched = {
  /** Fingers on the screen. */
  fingers: number;
  x: number;
  y: number;
  time: number;
  /** An entry is being dragged. */
  dragging: boolean;
};

const clearly = (dx: number, dy: number) => Math.abs(dx) > SIDEWAYS * Math.abs(dy);

/** Null if this touch cannot become a swipe. */
export function startSwipe(
  { fingers, x, y, time, dragging }: Touched,
  { width, scrolls }: { width: number; /** The area can scroll sideways. */ scrolls: boolean },
): Swipe | null {
  if (fingers !== 1 || dragging || scrolls || x < EDGE || x > width - EDGE) return null;
  return { x, y, time, sideways: false };
}

/** Null once it is no swipe, which it then never becomes again. */
export function moveSwipe(swipe: Swipe | null, { fingers, x, y, dragging }: Touched): Swipe | null {
  if (!swipe || fingers !== 1 || dragging) return null;
  const dx = x - swipe.x;
  const dy = y - swipe.y;
  if (swipe.sideways || Math.hypot(dx, dy) < DECIDE) return swipe;
  // Else it began as scrolling.
  return clearly(dx, dy) ? { ...swipe, sideways: true } : null;
}

/**
 * On release: 1 for a swipe to the left, which goes on, -1 to the right, and 0
 * for none. `fingers` are those that stay.
 */
export function endSwipe(swipe: Swipe | null, { fingers, x, y, time, dragging }: Touched): -1 | 0 | 1 {
  if (!swipe?.sideways || fingers !== 0 || dragging) return 0;
  const dx = x - swipe.x;
  if (!clearly(dx, y - swipe.y)) return 0;
  const fast = Math.abs(dx) >= FAST * Math.max(time - swipe.time, 1);
  if (Math.abs(dx) < (fast ? DISTANCE / 3 : DISTANCE)) return 0;
  return dx < 0 ? 1 : -1;
}
