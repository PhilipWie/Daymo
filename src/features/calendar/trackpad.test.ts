import { describe, expect, it } from "vitest";

import { wheelSwipe, type Gesture, type Wheel } from "./trackpad";

type Turn = [dx: number, dy?: number, after?: number];

/** The steps of a sequence of events, 16 ms apart unless said. */
function swipes(turns: Turn[], more: Partial<Wheel> | ((index: number) => Partial<Wheel>) = {}) {
  let gesture: Gesture | null = null;
  let time = 0;
  const steps: number[] = [];
  const taken: boolean[] = [];
  turns.forEach(([dx, dy = 0, after = 16], index) => {
    time += after;
    const other = typeof more === "function" ? more(index) : more;
    const wheel = { time, dx, dy, modified: false, scrolls: false, ...other };
    const heard = wheelSwipe(gesture, wheel);
    gesture = heard.gesture;
    if (heard.step) steps.push(heard.step);
    taken.push(heard.take);
  });
  return { steps, taken };
}

const slow: Turn[] = Array.from({ length: 60 }, () => [3]);
/** Gets faster, and then runs out for a long time. */
const fast: Turn[] = [
  4, 12, 28, 45, 60, 72, 70, 66, 58, 50, 44, 38, 33, 29, 25, 22, 19, 17, 15, 13, 11, 10, 9, 8, 7,
  6, 5, 5, 4, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1,
].map((dx) => [dx]);

describe("a swipe on a touch pad", () => {
  it("steps once when it is slow", () => {
    expect(swipes(slow).steps).toEqual([1]);
    expect(swipes(slow.map(([dx]) => [-dx])).steps).toEqual([-1]);
  });

  it("steps once when it is fast, also with a long run-out", () => {
    const { steps, taken } = swipes(fast);
    expect(steps).toEqual([1]);
    // So that the browser does not go back.
    expect(taken).not.toContain(false);
  });

  it("does not take a jerk in the run-out for a new swipe", () => {
    expect(swipes([...fast, [3], [1], [4], [2]]).steps).toEqual([1]);
  });

  it("steps twice for two swipes, after a pause or into the run-out", () => {
    expect(swipes([...fast, [4, 0, 300], ...fast]).steps).toEqual([1, 1]);
    expect(swipes([...fast.slice(0, 25), ...fast]).steps).toEqual([1, 1]);
    const back: Turn[] = fast.map(([dx]) => [-dx]);
    expect(swipes([...fast.slice(0, 20), ...back]).steps).toEqual([1, -1]);
  });

  it("does nothing up and down, also with jitter, or diagonally", () => {
    const vertical: Turn[] = [[0, 8], [3, 30], [-2, 45], [6, 2], [40, 3], [90, 1]];
    expect(swipes(vertical).steps).toEqual([]);
    expect(swipes(vertical).taken).not.toContain(true);
    const diagonal: Turn[] = Array.from({ length: 20 }, () => [20, 15]);
    expect(swipes(diagonal).steps).toEqual([]);
    expect(swipes(diagonal).taken).not.toContain(true);
  });

  it("steps for a fast swipe that follows scrolling without a pause", () => {
    const vertical: Turn[] = [[0, 8], [1, 30], [0, 12], [1, 4]];
    expect(swipes([...vertical, ...fast]).steps).toEqual([1]);
    // Two fast events can be jitter, and diagonal ones scroll.
    expect(swipes([...vertical, [40, 3], [90, 1], [2, 20]]).steps).toEqual([]);
    const diagonal: Turn[] = Array.from({ length: 10 }, () => [30, 15]);
    expect(swipes([...vertical, ...diagonal]).steps).toEqual([]);
  });

  it("leaves a wheel with Shift, and a pinch, alone", () => {
    expect(swipes(slow, { modified: true })).toEqual({
      steps: [],
      taken: slow.map(() => false),
    });
  });

  it("steps once for each coarse notch of a wheel that turns sideways", () => {
    expect(swipes([[100, 0, 400], [100, 0, 400], [-100, 0, 400]]).steps).toEqual([1, 1, -1]);
  });

  it("scrolls what can scroll, and does not step when that reaches its edge", () => {
    const edge = (index: number) => ({ scrolls: index < 8 });
    const { steps, taken } = swipes(fast, edge);
    expect(steps).toEqual([]);
    expect(taken.slice(0, 8)).not.toContain(true);
    // At the edge, the browser must not go back either.
    expect(taken.slice(8)).not.toContain(false);
    // A new swipe there steps.
    const twice = [...fast, [4, 0, 300] as Turn, ...fast];
    expect(swipes(twice, edge).steps).toEqual([1]);
  });
});
