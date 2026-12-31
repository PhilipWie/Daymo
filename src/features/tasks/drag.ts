// Reordering by dragging with a pointer: mouse, pen or finger. The handle needs
// `touch-action: none`, so that the finger drags it instead of scrolling; the
// rest of the page scrolls as usual. Plain DOM code without state of React, and
// styles only through the CSSOM, which the content security policy allows.

/** How far the pointer moves before it is a drag and not a click. */
const THRESHOLD = 5;
/** Near an edge, what holds the list scrolls. */
const EDGE = 72;
const SCROLL_STEP = 10;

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
  event: { button: number; pointerId: number; clientY: number; currentTarget: HTMLElement },
  onDrop: (after: string | null) => void,
) {
  if (event.button !== 0) return;
  const item = event.currentTarget.closest<HTMLElement>("[data-sort-id]")!;
  const list = item.parentElement!;
  const scroller = scrollerOf(item);
  const { pointerId } = event;
  const startY = event.clientY;
  const grab = startY - item.getBoundingClientRect().top;
  let y = startY;
  let offset = 0;
  let dragging = false;
  let frame = 0;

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

  function scroll() {
    const box = scroller?.getBoundingClientRect();
    const top = box?.top ?? 0;
    const bottom = box?.bottom ?? window.innerHeight;
    const step = y < top + EDGE ? -SCROLL_STEP : y > bottom - EDGE ? SCROLL_STEP : 0;
    if (step) {
      (scroller ?? window).scrollBy(0, step);
      follow();
    }
    frame = requestAnimationFrame(scroll);
  }

  function move(next: PointerEvent) {
    if (next.pointerId !== pointerId) return;
    y = next.clientY;
    if (!dragging) {
      if (Math.abs(y - startY) < THRESHOLD) return;
      dragging = true;
      item.setAttribute("data-dragging", "");
      document.body.classList.add("select-none");
      frame = requestAnimationFrame(scroll);
    }
    // It may have left the page meanwhile.
    if (!item.isConnected) return end(false);
    follow();
  }

  function end(drop: boolean) {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    if (!dragging) return;
    cancelAnimationFrame(frame);
    const index = target();
    const moved = index !== items().indexOf(item);
    const after = index === 0 ? null : (others()[index - 1]?.getAttribute("data-sort-id") ?? null);
    unmark();
    item.removeAttribute("data-dragging");
    item.style.transform = "";
    document.body.classList.remove("select-none");
    // The release is also a click on the handle, which must not open its menu.
    const swallow = (click: Event) => {
      click.stopPropagation();
      click.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, true));
    if (drop && moved && item.isConnected) onDrop(after);
  }

  function up(next: PointerEvent) {
    if (next.pointerId !== pointerId) return;
    y = next.clientY;
    end(true);
  }
  function cancel(next: PointerEvent) {
    if (next.pointerId === pointerId) end(false);
  }
  function key(press: KeyboardEvent) {
    if (press.key !== "Escape") return;
    // Not also the dialog around it.
    press.preventDefault();
    press.stopPropagation();
    end(false);
  }

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}
