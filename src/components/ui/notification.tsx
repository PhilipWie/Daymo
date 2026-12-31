"use client";

import { CircleAlert, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { stayOnPage } from "@/lib/changes/use-back-closes";
import { Button } from "./button";
import { subscribeToDialogs, topLayer } from "./open-dialogs";
import { useAnnouncement } from "./use-announcement";

const linkClass = "inline-flex min-h-11 items-center font-semibold underline";

/** A new `id` is a new message, even with the same text. */
export type NotificationMessage = {
  id: string | number;
  /** Line breaks are kept. */
  text: string;
  /**
   * Opens in a new tab, so that the page stays as it is. With `here`, it leads
   * to another page of the app and closes the message.
   */
  link?: {
    href: string;
    text: string;
    here?: boolean;
    /** With `here`: closes what lies over the page. False if it could not, then it stays. */
    leave?: () => boolean;
  };
  /** A button that does something and closes the message. */
  action?: { text: string; run: () => void };
  /** A second button. The message stays with the rest, so that both can be used. */
  also?: { text: string; run: () => void };
};

type NotificationProps = {
  /** `null` hides the notification. Keep the component mounted, so that changes are announced. */
  message: NotificationMessage | null;
  onDismiss: () => void;
  tone?: "info" | "error";
  /**
   * Milliseconds until it disappears. Errors stay until dismissed, unless this is
   * set. With `null`, any message stays.
   */
  duration?: number | null;
};

/**
 * Adds room below the page for as long as the message is shown, so that
 * everything it covers can be scrolled out from under it.
 */
function makeRoom(box: HTMLDivElement | null) {
  if (!box || typeof ResizeObserver === "undefined") return;
  const root = document.documentElement;
  const observer = new ResizeObserver(() => {
    const room = box.offsetHeight ? `${box.offsetHeight + 16}px` : "";
    document.body.style.paddingBottom = room;
    // Also for what scrolls to the focus, see `globals.css`.
    root.style.setProperty("--message-space", room || "0px");
  });
  observer.observe(box);
  return () => {
    observer.disconnect();
    document.body.style.paddingBottom = "";
    root.style.removeProperty("--message-space");
  };
}

/** Shown at the edge of the page, or inside the open dialog. It never takes the focus. */
export function Notification({
  message,
  tone = "info",
  duration = tone === "info" ? 6000 : undefined,
  onDismiss,
}: NotificationProps) {
  const t = useTranslations("Common");
  const target = useSyncExternalStore(subscribeToDialogs, topLayer, () => null);
  const announcement = useAnnouncement(message?.text ?? "", message?.id, target);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  /** The message whose second button was used, which it has no more. */
  const [used, setUsed] = useState<NotificationMessage["id"]>();
  const clock = useRef<{ id: NotificationMessage["id"]; left: number }>(null);
  const previousFocus = useRef<HTMLElement>(null);
  const expire = useEffectEvent(onDismiss);
  const paused = hovered || focused;
  const id = message?.id;

  // A box that disappears or moves gets no event when the pointer or the focus leave it.
  const place = message ? target : null;
  const [lastPlace, setLastPlace] = useState(place);
  if (place !== lastPlace) {
    setLastPlace(place);
    setHovered(false);
    setFocused(false);
  }

  useEffect(() => {
    if (id === undefined || duration === undefined || duration === null) {
      clock.current = null;
      return;
    }
    if (clock.current?.id !== id) clock.current = { id, left: duration };
    if (paused) return;

    const current = clock.current;
    const started = Date.now();
    const timer = setTimeout(() => expire(), current.left);

    return () => {
      clearTimeout(timer);
      current.left -= Date.now() - started;
    };
  }, [id, duration, paused]);

  if (!target) return null;

  return createPortal(
    <div className="pointer-events-none fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(var(--bottom-bar-height)+var(--quick-add-space)+env(safe-area-inset-bottom)+1rem)] left-[calc(1rem+env(safe-area-inset-left))] z-20 flex justify-center md:bottom-4 md:left-auto">
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {message && (
        <div
          ref={makeRoom}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={(event) => {
            setFocused(true);
            const from = event.relatedTarget;
            if (from instanceof HTMLElement && !event.currentTarget.contains(from)) {
              previousFocus.current = from;
            }
          }}
          onBlur={(event) => {
            // When the whole window loses the focus, it stays on this element.
            const box = event.currentTarget;
            if (!box.contains(event.relatedTarget) && !box.contains(document.activeElement)) {
              setFocused(false);
            }
          }}
          className={`pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-card border bg-surface py-1 pr-1 pl-4 shadow-raised ${tone === "error" ? "border-danger-ink" : "border-border"}`}
        >
          {tone === "error" && (
            <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger-ink" />
          )}
          <div className="min-w-0 flex-1 py-2 break-words">
            <p className="whitespace-pre-line">{message.text}</p>
            {message.action && (
              <button
                type="button"
                onClick={() => {
                  if (focused) previousFocus.current?.focus();
                  onDismiss();
                  message.action!.run();
                }}
                className={`${linkClass} mr-4 min-w-11`}
              >
                {message.action.text}
              </button>
            )}
            {message.also && used !== message.id && (
              <button
                type="button"
                onClick={(event) => {
                  // The button goes, so the focus moves to the next one.
                  if (document.activeElement === event.currentTarget) {
                    const box = event.currentTarget.parentElement!.parentElement!;
                    const others = [...box.querySelectorAll("button")];
                    others.find((other) => other !== event.currentTarget)?.focus();
                  }
                  setUsed(message.id);
                  message.also!.run();
                }}
                className={`${linkClass} mr-4 min-w-11`}
              >
                {message.also.text}
              </button>
            )}
            {message.link &&
              (message.link.here ? (
                <Link
                  href={message.link.href}
                  onClick={(event) => {
                    if (message.link!.leave?.() === false) return stayOnPage(event);
                    onDismiss();
                  }}
                  className={linkClass}
                >
                  {message.link.text}
                </Link>
              ) : (
                <a href={message.link.href} target="_blank" rel="noopener" className={linkClass}>
                  {message.link.text}
                </a>
              ))}
          </div>
          <Button
            variant="icon"
            aria-label={t("dismiss")}
            onClick={() => {
              // Give the focus back, so that it does not end up at the top of the page.
              if (focused) previousFocus.current?.focus();
              onDismiss();
            }}
          >
            <X aria-hidden="true" className="size-5" />
          </Button>
        </div>
      )}
    </div>,
    target,
  );
}
