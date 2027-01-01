"use client";

// Free places of the calendar, where a click makes a new event. They are not
// focusable, as there would be hundreds: with the keyboard, the "New entry"
// button is the way.
import { useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";

import { Positioned } from "./positioned";

/** How far the pointer may move for it to still be a click or a tap. */
const SLOP = 5;

export const isFree = (target: EventTarget) =>
  !(target instanceof Element && target.closest("a, button, li"));

function scrolled(element: Element) {
  const area = element.closest("[data-scrolls]");
  return `${area?.scrollTop} ${area?.scrollLeft}`;
}

/**
 * The handlers of an element with free space. `pick` is called for a click or a
 * tap on it, not after scrolling or dragging.
 */
export function useFreePlace() {
  const down = useRef<{ x: number; y: number; scrolled: string }>(null);
  return (pick: (event: MouseEvent<HTMLElement>) => void) => ({
    onPointerDown(event: PointerEvent<HTMLElement>) {
      const { button, clientX: x, clientY: y, currentTarget } = event;
      down.current = button === 0 ? { x, y, scrolled: scrolled(currentTarget) } : null;
    },
    onClick(event: MouseEvent<HTMLElement>) {
      const start = down.current;
      down.current = null;
      if (!start || event.button !== 0 || !isFree(event.target)) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP) return;
      if (scrolled(event.currentTarget) === start.scrolled) pick(event);
    },
  });
}

/** The minute of the day at which the half hour under the pointer starts. */
function halfHour({ clientY, currentTarget }: MouseEvent<HTMLElement>): number {
  const { top, height } = currentTarget.getBoundingClientRect();
  const half = height > 0 ? Math.floor(((clientY - top) / height) * 48) : 0;
  return Math.min(Math.max(half, 0), 47) * 30;
}

type Props = {
  className: string;
  day: string;
  onPick: (minute: number) => void;
  /** A press that may become a drag, which marks the time. */
  onMark?: (event: PointerEvent<HTMLDivElement>) => void;
  children: ReactNode;
};

/** The time axis of one day, with a hint of the half hour under the mouse. */
export function TimeAxis({ className, day, onPick, onMark, children }: Props) {
  const free = useFreePlace();
  const [hint, setHint] = useState<number>();
  const pick = free((event) => onPick(halfHour(event)));
  return (
    <div
      data-axis
      data-day={day}
      // Nothing gets selected by the drag, and iOS shows no menu for the press.
      className={`select-none [-webkit-touch-callout:none] ${className}`}
      onClick={pick.onClick}
      onPointerDown={(event) => {
        pick.onPointerDown(event);
        if (!onMark) return;
        setHint(undefined);
        onMark(event);
      }}
      onPointerMove={(event) =>
        // Not while something is dragged over it.
        setHint(
          event.pointerType === "mouse" && !event.buttons && isFree(event.target)
            ? halfHour(event)
            : undefined,
        )
      }
      onPointerLeave={() => setHint(undefined)}
    >
      {hint !== undefined && (
        <Positioned
          box={{ top: hint, height: 30 }}
          aria-hidden="true"
          data-hint
          className="pointer-events-none inset-x-0 rounded-item bg-surface-hover"
        />
      )}
      {children}
    </div>
  );
}
