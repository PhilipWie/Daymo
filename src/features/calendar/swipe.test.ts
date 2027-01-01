import { describe, expect, it } from "vitest";

import { endSwipe, moveSwipe, startSwipe, type Touched } from "./swipe";

const area = { width: 390, scrolls: false };
const at = (x: number, y: number, more: Partial<Touched> = {}): Touched => ({
  fingers: 1,
  x,
  y,
  time: 0,
  dragging: false,
  ...more,
});
const released = (x: number, y: number, time = 400, more: Partial<Touched> = {}) =>
  at(x, y, { fingers: 0, time, ...more });

/** From (200, 300) over these points, to where the finger leaves. */
function swipe(path: Touched[], last: Touched) {
  let state = startSwipe(at(200, 300), area);
  for (const point of path) state = moveSwipe(state, point);
  return endSwipe(state, last);
}

describe("a swipe", () => {
  it("goes on to the left and back to the right", () => {
    expect(swipe([at(180, 302)], released(140, 305))).toBe(1);
    expect(swipe([at(220, 298)], released(260, 295))).toBe(-1);
  });

  it("needs 50 px, or a third of that if it is fast", () => {
    expect(swipe([at(185, 300)], released(155, 300))).toBe(0);
    expect(swipe([at(185, 300)], released(150, 300))).toBe(1);
    expect(swipe([at(185, 300)], released(180, 300, 20))).toBe(1);
    expect(swipe([at(188, 300)], released(185, 300, 20))).toBe(0);
  });

  it("does not happen with a second finger at any time", () => {
    expect(startSwipe(at(200, 300, { fingers: 2 }), area)).toBeNull();
    expect(swipe([at(180, 300), at(160, 300, { fingers: 2 }), at(120, 300)], released(100, 300))).toBe(0);
    expect(swipe([at(150, 300)], released(100, 300, 400, { fingers: 1 }))).toBe(0);
  });

  it("does not happen while an entry is dragged, also if the drag began during it", () => {
    expect(startSwipe(at(200, 300, { dragging: true }), area)).toBeNull();
    expect(swipe([at(180, 300), at(150, 300, { dragging: true }), at(120, 300)], released(100, 300))).toBe(0);
    expect(swipe([at(150, 300)], released(100, 300, 400, { dragging: true }))).toBe(0);
  });

  it("does not happen where the area scrolls sideways", () => {
    expect(startSwipe(at(200, 300), { ...area, scrolls: true })).toBeNull();
  });

  it("does not start within 24 px of an edge of the window", () => {
    expect(startSwipe(at(23, 300), area)).toBeNull();
    expect(startSwipe(at(367, 300), area)).toBeNull();
    expect(startSwipe(at(24, 300), area)).not.toBeNull();
    expect(startSwipe(at(366, 300), area)).not.toBeNull();
  });

  it("does not happen if the movement began up or down", () => {
    expect(swipe([at(195, 315), at(120, 320)], released(100, 320))).toBe(0);
    // Also not diagonally.
    expect(swipe([at(190, 309)], released(100, 320))).toBe(0);
  });

  it("does not happen if it ends more up or down than to the side", () => {
    expect(swipe([at(180, 300)], released(130, 380))).toBe(0);
  });

  it("does not happen for a tap", () => {
    expect(swipe([at(203, 301)], released(203, 301, 20))).toBe(0);
  });
});
