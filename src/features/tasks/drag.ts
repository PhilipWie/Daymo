// Reordering by dragging with a pointer: mouse, pen or finger. The handle needs
// `touch-action: none`, so that the finger drags it instead of scrolling; the
// rest of the page scrolls as usual. Plain DOM code without state of React, and
// styles only through the CSSOM, which the content security policy allows.
import { edgeStep, startPointerDrag, type Press } from "@/lib/pointer-drag";

/** What scrolls around the item: a panel such as the sidebar, a dialog, or the page. */
export function scrollerOf(item: HTMLElement): HTMLElement | null {
  for (let box = item.parentElement; box && box !== document.body; box = box.parentElement) {
    if (box.tagName === "DIALOG") return box;
    const scrolls = /auto|scroll/.test(getComputedStyle(box).overflowY);
    if (scrolls && box.scrollHeight > box.clientHeight) return box;
  }
  return null;
}

/**
 * Starts to drag the item around `handle`: the closest `[data-sort-id]`, whose
 * siblings are the other items. On release, `onDrop` gets the sibling that the
 * item now follows, or null for the first place.
 */
export function startDrag(
  event: Press & { currentTarget: HTMLElement },
  onDrop: (after: string | null) => void,
) {
  const item = event.currentTarget.closest<HTMLElement>("[data-sort-id]")!;
  const list = item.parentElement!;
  const scroller = scrollerOf(item);
  const grab = event.clientY - item.getBoundingClientRect().top;
  let y = event.clientY;
  let offset = 0;

  const items = () => [...list.children].filter((child) => child.hasAttribute("data-sort-id"));
  const others = () => items().filter((child) => child !== item);
  const target = () =>
    others().filter((other) => {
      const box = other.getBoundingClientRect();
      return box.top + box.height / 2 < y;
    }).length;

  function unmark() {
    for (const other of items()) other.removeAttribute("data-drop");
  }

  function follow() {
    const layoutTop = item.getBoundingClientRect().top - offset;
    offset = y - grab - layoutTop;
    item.style.transform = `translateY(${offset}px)`;
    unmark();
    const index = target();
    if (index === items().indexOf(item)) return;
    const rest = others();
    if (index < rest.length) rest[index]!.setAttribute("data-drop", "before");
    else rest.at(-1)?.setAttribute("data-drop", "after");
  }

  startPointerDrag(event, {
    element: item,
    vertical: true,
    onStart: () => item.setAttribute("data-dragging", ""),
    onMove: (point) => {
      y = point.y;
      follow();
    },
    scroll: () => {
      const box = scroller?.getBoundingClientRect();
      const step = edgeStep(y, box?.top ?? 0, box?.bottom ?? window.innerHeight);
      if (step) (scroller ?? window).scrollBy(0, step);
      return !!step;
    },
    onEnd: (drop) => {
      const index = target();
      const moved = index !== items().indexOf(item);
      const after = index === 0 ? null : (others()[index - 1]?.getAttribute("data-sort-id") ?? null);
      unmark();
      item.removeAttribute("data-dragging");
      item.style.transform = "";
      if (drop && moved) onDrop(after);
    },
  });
}
