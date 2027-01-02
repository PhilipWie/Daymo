"use client";

// The timer over the whole window, and in the full screen of the browser where
// there is one. It is a modal dialog, so that the page behind is out of reach.
import { Minimize } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { restoreFocus } from "@/components/ui/dialog";
import { DOUBLE_CLICK } from "@/components/ui/double-click";
import { addOpenDialog } from "@/components/ui/open-dialogs";
import type { FocusStateView } from "@/lib/focus";

import {
  CancelQuestion,
  doneRounds,
  Rounds,
  RoundsText,
  SessionButtons,
  SessionName,
  sessionSender,
} from "./focus-panel";
import type { useFocus } from "./focus-provider";
import { clockText } from "./state";

/** As long as the view waits for the browser before it opens. */
const WAIT_FOR_BROWSER = 500;

/**
 * Asks the browser for its full screen, which it only allows within a click.
 * Resolves to whether it was entered. Null if there is nothing to ask for: the
 * browser cannot, as on an iPhone, or an element is in full screen already.
 */
export function enterBrowserFullScreen(): Promise<boolean> | null {
  const root = document.documentElement;
  if (document.fullscreenElement || !document.fullscreenEnabled || !root.requestFullscreen) {
    return null;
  }
  return root.requestFullscreen().then(
    () => true,
    () => false,
  );
}

type FullScreenProps = {
  /** From `enterBrowserFullScreen`. */
  request: Promise<boolean> | null;
  state: FocusStateView;
  remaining: number;
  act: ReturnType<typeof useFocus>["act"];
  onAct: (outcome: Promise<unknown>) => void;
  onStartNext: () => void;
  /** A session was ended and the server has not said yet what comes next. */
  ending: boolean;
  /** Whether the cancel question is open. */
  asking: boolean;
  onAsk: (ask: boolean) => void;
  onClose: () => void;
  /** Escape: closes what is on top. */
  onEscape: () => void;
  /** Places for the focus after closing. */
  returnFocus: () => (Element | null)[];
};

export function FullScreen({
  request,
  state,
  remaining,
  act,
  onAct,
  onStartNext,
  ending,
  asking,
  onAsk,
  onClose,
  onEscape,
  returnFocus,
}: FullScreenProps) {
  const t = useTranslations("Focus");
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { session } = state;
  /** The browser's full screen is ours to end. */
  const entered = useRef(false);
  const mounted = useRef(false);
  const [cancelled, setCancelled] = useState(false);

  const focusPrimary = () => ref.current?.querySelector<HTMLElement>("[data-primary]")?.focus();
  const places = useEffectEvent(returnFocus);
  const close = useEffectEvent(onClose);

  function leaveBrowser() {
    const ours = entered.current && document.fullscreenElement === document.documentElement;
    entered.current = false;
    // It may be gone already.
    if (ours) void document.exitFullscreen().catch(() => {});
  }
  const leaveBrowserNow = useEffectEvent(leaveBrowser);

  useEffect(() => {
    const dialog = ref.current!;
    mounted.current = true;
    let gone = false;
    let remove: (() => void) | undefined;
    function show() {
      dialog.showModal();
      focusPrimary();
      remove = addOpenDialog(dialog);
    }

    // What goes into full screen after the dialog was shown is painted above it.
    // So the dialog waits for the browser, and is shown again if that took long.
    const timer = request ? setTimeout(show, WAIT_FOR_BROWSER) : undefined;
    if (!request) show();
    void request?.then((done) => {
      if (done) entered.current = true;
      // Left before the browser answered.
      if (!mounted.current) return leaveBrowserNow();
      if (gone) return;
      clearTimeout(timer);
      if (!remove) return show();
      if (!done) return;
      const focused = document.activeElement;
      // With the dialogs on top of it, such as the cancel question.
      for (const each of [dialog, ...dialog.querySelectorAll<HTMLDialogElement>("dialog[open]")]) {
        each.close();
        each.showModal();
      }
      if (focused instanceof HTMLElement) focused.focus();
    });

    return () => {
      gone = true;
      mounted.current = false;
      clearTimeout(timer);
      remove?.();
      dialog.close();
      restoreFocus(places());
      // A moment later, as development mode runs effects twice.
      queueMicrotask(() => {
        if (!mounted.current) leaveBrowserNow();
      });
    };
  }, [request]);

  // The browser left its full screen by itself, such as on Escape, which then
  // does not arrive as a key. With the question open, the view stays.
  const left = useEffectEvent(() => {
    if (document.fullscreenElement || !entered.current) return;
    entered.current = false;
    if (!asking) close();
  });
  useEffect(() => {
    const changed = () => left();
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);

  // Closed after the question is gone, which gives its focus back first.
  useEffect(() => {
    if (cancelled) close();
  }, [cancelled]);

  // After a start or an end the buttons are others.
  const changedAt = useRef(0);
  useEffect(() => {
    changedAt.current = Date.now();
    const at = document.activeElement;
    if (ref.current?.open && (at === document.body || at === ref.current)) focusPrimary();
  }, [session?.id]);

  /** Not by the second press of a double one on the button that ended the session. */
  function startNext() {
    if (Date.now() - changedAt.current > DOUBLE_CLICK) onStartNext();
  }

  const time = clockText(remaining);
  const send = session && sessionSender(session, act, onAct);
  const focus = session?.kind === "focus";
  const done = doneRounds(state.rounds, session ? !focus : state.suggested !== "focus");

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // As in `Dialog`: Escape as a key, other requests to close as `cancel`.
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) {
          return;
        }
        event.preventDefault();
        onEscape();
      }}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onEscape();
      }}
      // Closed by the browser anyway. The event arrives late, it may be open again.
      onClose={(event) => {
        if (event.target === event.currentTarget && !event.currentTarget.open) onClose();
      }}
      // The colours of the panel are inside, so that a message keeps its own.
      className="m-0 h-dvh max-h-none w-full max-w-none flex-col border-0 bg-accent p-0 text-text open:flex"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pt-[calc(0.75rem+env(safe-area-inset-top))] pr-[calc(1rem+env(safe-area-inset-right))] pb-[calc(0.75rem+env(safe-area-inset-bottom))] pl-[calc(1rem+env(safe-area-inset-left))] text-on-accent [--focus-ring:var(--accent-ring)]">
        {session && (
          <Button
            variant="ghostOnAccent"
            aria-label={t("fullScreen.leave")}
            title={t("fullScreen.leave")}
            className="w-11 shrink-0 self-end px-0!"
            onClick={onClose}
          >
            <Minimize aria-hidden="true" className="size-5" />
          </Button>
        )}
        <div className="m-auto flex w-full max-w-4xl flex-col items-center gap-[min(1.5rem,3dvh)] text-center">
          {session ? (
            <SessionName session={session} id={titleId} className="w-full" />
          ) : (
            <p id={titleId} className="font-display text-3xl font-semibold">
              {t("fullScreen.over")}
            </p>
          )}
          {session && (
            // Not a live region: a screen reader must not say every second.
            <p
              role="timer"
              aria-live="off"
              // Smaller from 100 minutes on, so that it fits a narrow phone.
              className={`font-display ${time.length > 5 ? "text-[min(21vw,34dvh)]" : "text-[min(26vw,34dvh)]"} leading-[0.9] font-bold tracking-[-0.03em] tabular-nums`}
            >
              {time}
            </p>
          )}
          <div className="w-full max-w-md">
            <Rounds done={done} progress={focus ? 1 - remaining / session.plannedSeconds : 0} />
          </div>
          <RoundsText state={state} done={done} focus={focus} />
          <div className="flex flex-wrap justify-center gap-2">
            {session ? (
              <SessionButtons
                onAccent
                session={session}
                send={send!}
                onCancel={() => onAsk(true)}
              />
            ) : (
              <>
                {/* Held back, not removed, so that it keeps the focus. */}
                <Button data-primary variant="onAccent" pending={ending} onClick={startNext}>
                  {ending ? t("fullScreen.next") : t(`timeUp.start.${state.suggested}`)}
                </Button>
                <Button variant="ghostOnAccent" onClick={onClose}>
                  {t("fullScreen.leave")}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
      {asking && (
        // Not in the colours of the panel.
        <CancelQuestion
          onKeep={() => onAsk(false)}
          onConfirm={() => {
            onAsk(false);
            send?.("cancel");
            // Closes at once. Should the cancel fail, the session is back on the
            // page, with the message about it.
            setCancelled(true);
          }}
        />
      )}
    </dialog>
  );
}
