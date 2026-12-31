"use client";

// The one place that sets computed positions. The policy of the app allows no
// `style` attributes, so they are set on the element before it is painted.
import { useLayoutEffect, useRef, type HTMLAttributes } from "react";

export type Box = {
  /** Minutes from the start of the day. */
  top: number;
  height?: number;
  /** Parts of the width, from 0 to 1. */
  left?: number;
  width?: number;
};

type Props = HTMLAttributes<HTMLElement> & {
  as?: "li" | "div";
  box: Box;
  /** `parts`: also `top` and `height` are parts, from 0 to 1. */
  unit?: "minutes" | "parts";
};

export function Positioned({
  as: Element = "div",
  box,
  unit = "minutes",
  className = "",
  ...props
}: Props) {
  const ref = useRef<HTMLElement>(null);
  const { top, height, left, width } = box;

  useLayoutEffect(() => {
    const element = ref.current!;
    const down = (value: number) =>
      unit === "parts" ? `${value * 100}%` : `calc(${value / 60} * var(--hour))`;
    element.style.setProperty("top", down(top));
    if (height !== undefined) element.style.setProperty("height", down(height));
    if (left !== undefined) element.style.setProperty("left", `${left * 100}%`);
    if (width !== undefined) element.style.setProperty("width", `${width * 100}%`);
    element.dataset.placed = "";
  }, [top, height, left, width, unit]);

  return (
    <Element
      // Both elements take the same attributes.
      ref={ref as never}
      // Not seen before it has its place, as the server's HTML has none.
      className={`absolute not-data-placed:invisible ${className}`}
      {...props}
    />
  );
}
