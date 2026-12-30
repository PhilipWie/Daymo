"use client";

import { CircleAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "./button";

type NotificationProps = {
  /** `null` hides the notification. Keep the component mounted, so that changes are announced. */
  message: string | null;
  onDismiss: () => void;
  tone?: "info" | "error";
  /** Milliseconds until it disappears. Errors stay until dismissed, unless this is set. */
  duration?: number;
};

export function Notification({ message, tone = "info", duration, onDismiss }: NotificationProps) {
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--bottom-bar-height)+env(safe-area-inset-bottom)+1rem)] z-20 flex justify-center md:right-4 md:bottom-4 md:left-auto"
    >
      {message !== null && (
        // A new message starts with a new timer.
        <Message
          key={message}
          message={message}
          tone={tone}
          duration={duration ?? (tone === "info" ? 6000 : undefined)}
          onDismiss={onDismiss}
        />
      )}
    </div>
  );
}

function Message({ message, tone, duration, onDismiss }: NotificationProps & { message: string }) {
  const t = useTranslations("Common");
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remaining = useRef(duration);
  const previousFocus = useRef<HTMLElement | null>(null);
  const paused = hovered || focused;
  const expire = useEffectEvent(onDismiss);

  useEffect(() => {
    if (paused || remaining.current === undefined) return;

    const started = Date.now();
    const timer = setTimeout(() => expire(), remaining.current);

    return () => {
      clearTimeout(timer);
      if (remaining.current !== undefined) remaining.current -= Date.now() - started;
    };
  }, [paused]);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={(event) => {
        setFocused(true);
        if (!event.currentTarget.contains(event.relatedTarget)) {
          previousFocus.current = event.relatedTarget as HTMLElement | null;
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      className={`pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-md border bg-surface py-1 pr-1 pl-4 ${tone === "error" ? "border-danger" : "border-control"}`}
    >
      {tone === "error" && (
        <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
      )}
      <p className="min-w-0 flex-1 py-2">{message}</p>
      <Button
        variant="quiet"
        aria-label={t("dismiss")}
        onClick={() => {
          // Give the focus back, so that it does not end up at the top of the page.
          if (focused) previousFocus.current?.focus();
          onDismiss();
        }}
        className="px-0!"
      >
        <X aria-hidden="true" className="size-5" />
      </Button>
    </div>
  );
}
