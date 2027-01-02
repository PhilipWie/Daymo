// Dragging with a pointer: mouse, pen or finger. What the order of the tasks and
// the calendar share: when a press becomes a drag, following the pointer,
// scrolling near an edge, Escape, and cleaning up. Plain DOM code.

/** How far the pointer moves before it is a drag and not a click. */
const THRESHOLD = 5;
/** How long a finger rests until it drags, and how far it may move meanwhile. */
export const LONG_PRESS = 400;
const PRESS_SLOP = 8;
/** Near an edge, what holds the content scrolls. */
const EDGE = 72;
const SCROLL_STEP = 10;
/** After a finger, the click can come this much later than the release. */
export const LATE_CLICK = 400;

export type Point = { x: number; y: number };

export type Press = {
  button: number;
  pointerId: number;
  pointerType?: string;
  isPrimary?: boolean;
  ctrlKey?: boolean;
  clientX: number;
  clientY: number;
};

export type DragHandlers = {
  /** What is dragged. Without it on the page, the drag is over. */
  element: Element;
  /** Only the way up and down counts for the threshold. */
  vertical?: boolean;
  /** A finger drags only after a rest, so that it can scroll before. */
  longPress?: boolean;
  /** A pen waits as a finger does, so that it can scroll. */
  penWaits?: boolean;
  /** The drag begins. After a long press, at the point where the finger is then. */
  onStart: (start: Point) => void;
  onMove: (point: Point) => void;
  /** Scrolls a step if the pointer is near an edge. True if it did. */
  scroll: (point: Point, start: Point) => boolean;
  /** Only after `onStart`. `drop` says that it was released, not given up. */
  onEnd: (drop: boolean) => void;
};

/** One pointer at a time. */
let busy = false;

/** The step towards an edge of the area from `from` to `to` that is near. */
export function edgeStep(at: number, from: number, to: number): number {
  return at < from + EDGE ? -SCROLL_STEP : at > to - EDGE ? SCROLL_STEP : 0;
}

/** The release is also a click, which must not open or create anything. */
export function swallowClick(wait: number) {
  const swallow = (click: Event) => {
    click.stopPropagation();
    click.preventDefault();
    remove();
  };
  const remove = () => {
    window.removeEventListener("click", swallow, true);
    window.removeEventListener("pointerdown", remove, true);
  };
  window.addEventListener("click", swallow, true);
  window.addEventListener("pointerdown", remove, true);
  setTimeout(remove, wait);
}

/**
 * Follows a press until it is released. Returns how to give it up, or null if it
 * is ignored.
 */
export function startPointerDrag(press: Press, handlers: DragHandlers): (() => void) | null {
  // With ctrl, macOS opens the context menu, which can swallow the release.
  if (press.button !== 0 || press.ctrlKey || busy) return null;
  // Where a finger has to rest, a second one is there to zoom, not to drag.
  if (handlers.longPress && press.pointerType === "touch" && press.isPrimary === false) return null;
  busy = true;
  const { pointerId, pointerType } = press;
  const { element } = handlers;
  const held = pointerType === "touch" || (pointerType === "pen" && !!handlers.penWaits);
  const waits = !!handlers.longPress && held;
  const start = { x: press.clientX, y: press.clientY };
  let point = start;
  let dragging = false;
  let over = false;
  let frame = 0;
  const timer = waits ? setTimeout(lift, LONG_PRESS) : undefined;

  function lift() {
    if (!element.isConnected) return end(false);
    dragging = true;
    document.body.classList.add("select-none");
    // What a resting finger moved must not move what it lifts.
    handlers.onStart(waits ? point : start);
    window.addEventListener("scroll", scrolled, { capture: true, passive: true });
    frame = requestAnimationFrame(tick);
  }

  function tick() {
    if (!element.isConnected) return end(false);
    if (handlers.scroll(point, start)) handlers.onMove(point);
    frame = requestAnimationFrame(tick);
  }

  // The wheel scrolls under a pointer that rests.
  function scrolled() {
    if (!element.isConnected) return end(false);
    handlers.onMove(point);
  }

  function move(next: PointerEvent) {
    if (next.pointerId !== pointerId) return;
    // The release got lost: nothing is held any more.
    if (pointerType !== "touch" && !(next.buttons & 1)) return end(false);
    point = { x: next.clientX, y: next.clientY };
    if (!dragging) {
      const far = handlers.vertical
        ? Math.abs(point.y - start.y)
        : Math.hypot(point.x - start.x, point.y - start.y);
      // A finger that moves before the rest is over wants to scroll.
      if (waits) {
        if (far > PRESS_SLOP) end(false);
        return;
      }
      if (far < THRESHOLD) return;
      lift();
    }
    // It may have left the page meanwhile.
    if (!element.isConnected) return end(false);
    handlers.onMove(point);
  }

  function end(drop: boolean, released = true) {
    if (over) return;
    over = true;
    busy = false;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerdown", another, true);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("touchmove", hold);
    window.removeEventListener("contextmenu", menu, true);
    window.removeEventListener("scroll", scrolled, true);
    window.removeEventListener("pagehide", leave);
    if (!dragging) return;
    document.body.classList.remove("select-none");
    const wait = pointerType === "touch" || waits ? LATE_CLICK : 0;
    if (released) swallowClick(wait);
    else {
      // Given up while still pressed: the click comes with the release.
      // A new press shows that the release got lost.
      const release = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        window.removeEventListener("pointerup", release, true);
        window.removeEventListener("pointercancel", release, true);
        window.removeEventListener("pointerdown", release, true);
        if (next.type === "pointerup") swallowClick(wait);
      };
      window.addEventListener("pointerdown", release, true);
      window.addEventListener("pointerup", release, true);
      window.addEventListener("pointercancel", release, true);
    }
    handlers.onEnd(drop);
  }

  // A second finger ends a press that still waits. A drag goes on.
  function another(next: PointerEvent) {
    if (!dragging && next.pointerId !== pointerId && next.pointerType === "touch") end(false);
  }
  function up(next: PointerEvent) {
    if (next.pointerId !== pointerId) return;
    point = { x: next.clientX, y: next.clientY };
    if (dragging) handlers.onMove(point);
    end(dragging && element.isConnected);
  }
  function cancel(next: PointerEvent) {
    if (next.pointerId === pointerId) end(false);
  }
  function key(pressed: KeyboardEvent) {
    if (pressed.key !== "Escape" || !dragging) return;
    // Not also the dialog around it.
    pressed.preventDefault();
    pressed.stopPropagation();
    end(false, false);
  }
  const leave = () => end(false);
  // A finger must not scroll the page once it drags. A pen would start to scroll
  // before the threshold, and the browser does not let it be stopped later.
  function hold(touch: TouchEvent) {
    if ((dragging || (pointerType === "pen" && !waits)) && touch.cancelable) touch.preventDefault();
  }
  // A long press of a finger or pen would open the menu. For a mouse it opens,
  // and may swallow the release.
  function menu(event: Event) {
    if (pointerType === "touch" || pointerType === "pen") event.preventDefault();
    else end(false, false);
  }

  if (waits) window.addEventListener("pointerdown", another, true);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  window.addEventListener("touchmove", hold, { passive: false });
  window.addEventListener("contextmenu", menu, true);
  window.addEventListener("pagehide", leave);
  return () => end(false, false);
}

/**
 * Safari on iOS only lets a listener stop the scrolling that is added during a
 * gesture if there was one that is not passive before the touch began. Call it
 * where something can be dragged after a long press. Returns how to remove it.
 */
export function prepareTouchDrag(): () => void {
  const nothing = () => {};
  window.addEventListener("touchmove", nothing, { passive: false });
  return () => window.removeEventListener("touchmove", nothing);
}
