// A swipe to the side with two fingers on a touch pad, which arrives as many
// wheel events with a long run-out. One swipe is one step. Pure functions.

/** Events that are this far apart belong to two swipes. */
export const WHEEL_PAUSE = 200;
/** Sideways this far is a step. */
export const STEP_AFTER = 60;
/** After this much movement it is clear which way it goes. */
const DECIDE_AFTER = 10;
/** A run-out only gets slower. This much faster again, it is a new swipe. */
const FASTER = 8;

export type Wheel = {
  time: number;
  /** In pixels. Positive if the fingers move to the left, with natural scrolling. */
  dx: number;
  dy: number;
  /** Ctrl or Cmd, which zoom, or Shift, which turns the wheel of a mouse sideways. */
  modified: boolean;
  /** What is under the pointer can still scroll this way by itself. */
  scrolls: boolean;
};

export type Gesture = {
  /** `over` once it has stepped or scrolled: nothing more comes of this swipe. */
  phase: "start" | "sideways" | "other" | "over";
  last: number;
  x: number;
  y: number;
  /** Events in a row of `other` that go fast and clearly to the side. */
  run: number;
  /** Of the run-out: the fastest and, since then, the slowest event. */
  peak: number;
  low: number;
};

const start: Gesture = { phase: "start", last: -Infinity, x: 0, y: 0, run: 0, peak: 0, low: Infinity };

export type Heard = {
  gesture: Gesture;
  /** To the days before (-1) or after (1). */
  step: -1 | 0 | 1;
  /** The browser must not do anything with it, such as going back. */
  take: boolean;
};

/** So many of them end scrolling up and down: fewer can be its jitter. */
const NEW_SWIPE_AFTER = 3;

/** The run-out gets slower. Faster again, or the other way, is a new swipe. */
function again({ peak, low, x }: Gesture, dx: number): boolean {
  const speed = Math.abs(dx);
  if (speed > FASTER && Math.sign(dx) !== Math.sign(x)) return true;
  // Not while the fingers of this swipe still get faster.
  return low < peak / 2 && speed > low * 2 + FASTER;
}

export function wheelSwipe(before: Gesture | null, wheel: Wheel): Heard {
  const { time, dx, dy, modified, scrolls } = wheel;
  if (modified) return { gesture: before ?? start, step: 0, take: false };
  const sideways = Math.abs(dx) > Math.abs(dy);
  let gesture = before && time - before.last <= WHEEL_PAUSE ? before : start;
  if (gesture.phase === "over" && sideways && again(gesture, dx)) gesture = start;
  if (gesture.phase === "other") {
    // A new swipe to the side, without a pause after scrolling. Diagonal
    // movements are not clear enough for it.
    const fast = Math.abs(dx) > FASTER && Math.abs(dx) >= 3 * Math.abs(dy);
    const run = fast ? gesture.run + 1 : 0;
    gesture = run >= NEW_SWIPE_AFTER ? start : { ...gesture, run };
  }

  const { run } = gesture;
  let { phase, x, y, peak, low } = gesture;
  let step: Heard["step"] = 0;
  if (phase === "start" || phase === "sideways") {
    x += dx;
    y += dy;
    if (phase === "start" && Math.abs(x) + Math.abs(y) >= DECIDE_AFTER) {
      // Clearly sideways: diagonal movements scroll.
      phase = Math.abs(x) >= 2 * Math.abs(y) ? "sideways" : "other";
      // What scrolls by itself does so first, and this swipe never steps.
      if (phase === "sideways" && scrolls) phase = "over";
    }
    if (phase === "sideways" && Math.abs(x) >= STEP_AFTER) {
      step = x > 0 ? 1 : -1;
      phase = "over";
    }
  }
  const speed = Math.abs(dx);
  if (speed > peak) {
    peak = speed;
    low = Infinity;
  } else if (sideways) {
    low = Math.min(low, speed);
  }
  return {
    gesture: { phase, last: time, x, y, run, peak, low },
    step,
    take: phase !== "other" && sideways && !scrolls,
  };
}
