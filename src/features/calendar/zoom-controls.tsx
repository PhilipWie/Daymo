"use client";

// The buttons and keys that make the hours of day and week larger or smaller.
// The keys can be turned off together with the other keys (WCAG 2.1.4).
import { ZoomIn, ZoomOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isPlainKeyPress, useShortcut } from "@/features/quick-add/shortcut";

import { useZoom, zoomBy } from "./use-zoom";
import { maxZoom, minZoom } from "./zoom";

const stepOfKey: Record<string, number> = { "+": 1, "=": 1, "-": -1 };

export function ZoomButtons() {
  const t = useTranslations("Calendar.zoom");
  const zoom = useZoom();
  const keys = useShortcut();
  const button = (step: 1 | -1) => {
    const end = zoom === (step > 0 ? maxZoom : minZoom);
    const Icon = step > 0 ? ZoomIn : ZoomOut;
    return (
      <button
        type="button"
        aria-label={t(step > 0 ? "in" : "out")}
        title={t(step > 0 ? "in" : "out")}
        // ARIA writes the plus key as a word, as `+` joins keys there.
        aria-keyshortcuts={keys ? (step > 0 ? "Plus" : "-") : undefined}
        // Not `disabled`, which would move the focus away.
        aria-disabled={end || undefined}
        onClick={() => zoomBy(step, zoom)}
        className="flex size-11 cursor-pointer items-center justify-center rounded-control bg-control text-text-strong hover:brightness-95 aria-disabled:cursor-default aria-disabled:opacity-60"
      >
        <Icon aria-hidden="true" className="size-5" />
      </button>
    );
  };
  return (
    <div role="group" aria-label={t("label")} className="flex gap-1.5">
      {button(-1)}
      {button(1)}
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
