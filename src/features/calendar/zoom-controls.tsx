"use client";

// The menu entries and keys that make the hours of day and week larger or smaller.
// The keys can be turned off together with the other keys (WCAG 2.1.4).
import { RotateCcw, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isPlainKeyPress, useShortcut } from "@/features/quick-add/shortcut";

import { useZoom, zoomBy, zoomTo } from "./use-zoom";
import { defaultZoom, maxZoom, minZoom } from "./zoom";

const stepOfKey: Record<string, number> = { "+": 1, "=": 1, "-": -1 };

/** In the menu of the calendar, which stays open for the next step. */
export function ZoomEntries({ className }: { className: string }) {
  const t = useTranslations("Calendar.zoom");
  const zoom = useZoom();
  const keys = useShortcut();
  const entry = (name: "in" | "out" | "reset", Icon: LucideIcon, end: number, go: () => void) => (
    <button
      type="button"
      // ARIA writes the plus key as a word, as `+` joins keys there.
      aria-keyshortcuts={keys && name !== "reset" ? (name === "in" ? "Plus" : "-") : undefined}
      // Not `disabled`, which would move the focus away.
      aria-disabled={zoom === end || undefined}
      onClick={go}
      className={`${className} aria-disabled:cursor-default aria-disabled:opacity-60`}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      {t(name)}
    </button>
  );
  return (
    <div role="group" aria-label={t("label")} className="flex flex-col gap-0.5">
      {entry("in", ZoomIn, maxZoom, () => zoomBy(1, zoom))}
      {entry("out", ZoomOut, minZoom, () => zoomBy(-1, zoom))}
      {entry("reset", RotateCcw, defaultZoom, () => zoomTo(defaultZoom, zoom))}
    </div>
  );
}

/** Once on the page: the keys, and what says the new size. */
export function ZoomKeys() {
  const t = useTranslations("Calendar.zoom");
  const zoom = useZoom();
  const keys = useShortcut();
  // Nothing is said of the size that the page opens with.
  const [opened] = useState(zoom);
  const [changed, setChanged] = useState(false);
  if (!changed && zoom !== opened) setChanged(true);

  const said = useRef<HTMLParagraphElement>(null);

  const press = useEffectEvent((event: KeyboardEvent) => {
    // Hidden at this width, together with the hours.
    if (said.current?.checkVisibility?.() === false) return;
    const step = stepOfKey[event.key];
    // Shift is needed for `+` on some keyboards. With Ctrl or Cmd, these keys
    // stay those of the browser.
    if (!keys || !step || !isPlainKeyPress(event, { shift: true })) return;
    event.preventDefault();
    zoomBy(step, zoom);
  });
  useEffect(() => {
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  return (
    <p ref={said} aria-live="polite" className="sr-only">
      {changed && t("level", { level: zoom - minZoom + 1, count: maxZoom - minZoom + 1 })}
    </p>
  );
}
