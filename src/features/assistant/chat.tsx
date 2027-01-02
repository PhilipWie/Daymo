"use client";

// The chat on Today: what was said, with the cards, and the input at the bottom.
import { ArrowUp, Eraser, Square } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { FailureMessage } from "@/components/ui/failure-message";
import { Spinner } from "@/components/ui/spinner";
import { useAnnouncement } from "@/components/ui/use-announcement";
import { assistantLimits } from "@/lib/assistant";
import type { PlainDate } from "@/lib/format";

import { useAssistant } from "./assistant-provider";
import { Card } from "./cards";
import {
  answerText,
  hasChanges,
  unfinished,
  type Answer,
  type ChatFailure,
  type Item,
} from "./chat-state";

const examples = ["important", "week", "plan"] as const;

/** Sending the same again cannot work. Anything else, also what is unknown, can. */
const notWorthRetrying: ChatFailure[] = [
  "bad_key",
  "no_key",
  "key_unreadable",
  "key_removed",
  "no_model",
  "refused",
  "too_long",
  "rejected",
];
/** What the settings can mend. */
const forSettings: ChatFailure[] = [
  "bad_key",
  "no_key",
  "key_unreadable",
  "key_removed",
  "no_model",
  "no_provider",
];

/** How near to the end of the page still counts as there. */
const NEAR_END = 80;

/** Keeps the end in view while the user is there. */
function useFollowEnd(items: Item[]) {
  const atEnd = useRef(true);
  const length = useRef(0);
  useEffect(() => {
    const look = () => {
      const { scrollHeight } = document.documentElement;
      atEnd.current = window.innerHeight + window.scrollY >= scrollHeight - NEAR_END;
    };
    window.addEventListener("scroll", look, { passive: true });
    return () => window.removeEventListener("scroll", look);
  }, []);
  useLayoutEffect(() => {
    // A new message of the user is followed wherever they were.
    if (items.length > length.current) atEnd.current = true;
    length.current = items.length;
    if (items.length && atEnd.current) {
      window.scrollTo({ top: document.documentElement.scrollHeight });
    }
  }, [items]);
}

function Failure({ answer, onRetry }: { answer: Answer; onRetry?: () => void }) {
  const t = useTranslations("Assistant");
  const failure = answer.failure!;
  // Without any connection it is most likely that nothing was sent.
  const maybe = unfinished(answer) || (!!answer.lost && failure !== "offline");
  const changed = hasChanges(answer) ? "changed" : maybe ? "maybeChanged" : null;
  const key = `failure.${failure}` as "failure.other";
  const said = t(t.has(key) ? key : "failure.other");
  return (
    <div className="flex flex-col items-start gap-2">
      <FailureMessage failure={[said, changed && t(changed)].filter(Boolean).join(" ")} />
      <div className="flex flex-wrap gap-2">
        {onRetry && !notWorthRetrying.includes(failure) && (
          <Button variant="secondary" onClick={onRetry}>
            {t("retry")}
          </Button>
        )}
        {forSettings.includes(failure) && (
          <Link href="/settings" className="inline-flex min-h-11 items-center font-semibold underline">
            {t("toSettings")}
          </Link>
        )}
      </div>
    </div>
  );
}

type Props = {
  /** The day that it is now. */
  day: PlainDate;
  /** Today's entries, above the empty chat where there is no schedule beside it. */
  children?: ReactNode;
  /** There, what stands for them once there is a chat. */
  above?: ReactNode;
};

export function Chat({ day, children, above }: Props) {
  const t = useTranslations("Assistant");
  const { items, draft, setDraft, busy, ended, send, retry, stop, clear } = useAssistant();
  const field = useRef<HTMLTextAreaElement>(null);
  useFollowEnd(items);
  const last = items.at(-1);

  // Leaving the page ends the request.
  const stopNow = useRef(stop);
  useEffect(() => {
    stopNow.current = stop;
  });
  useEffect(() => () => stopNow.current(), []);

  // As high as what is in it.
  useLayoutEffect(() => {
    const input = field.current!;
    input.style.setProperty("height", "auto");
    if (input.scrollHeight) input.style.setProperty("height", `${input.scrollHeight}px`);
  }, [draft]);

  /** A newer server may name a reason that this page does not know. */
  function noteOf(reason: string) {
    const key = `note.${reason}` as "note.other";
    return t(t.has(key) ? key : "note.other");
  }

  // A browser can bring back what was typed, which is no longer in the chat.
  const typed = useRef(draft);
  useEffect(() => {
    typed.current = draft;
  });
  useEffect(() => {
    const restore = () => {
      if (field.current) field.current.value = typed.current;
    };
    restore();
    if (document.readyState === "complete") return;
    window.addEventListener("load", restore);
    return () => window.removeEventListener("load", restore);
  }, []);

  // An answer is read out once, when it is whole.
  const streaming = last?.role === "assistant" && last.status === "streaming" ? last.id : 0;
  const [watched, setWatched] = useState(streaming);
  const [said, setSaid] = useState({ id: 0, text: "" });
  if (watched !== streaming) {
    setWatched(streaming);
    const answer = items.find((item) => item.id === watched) as Answer | undefined;
    // A failure says itself.
    if (answer && answer.status !== "failed") {
      const text = answer.status === "stopped" ? "" : answerText(answer);
      const plain = answer.status === "stopped" ? t("stopped") : t("answerReady");
      const limit = answer.note && noteOf(answer.note);
      const whole = [text ? t("answerSaid", { text }) : plain, limit].filter(Boolean);
      setSaid({ id: watched, text: whole.join(" ") });
    }
  }
  // Nothing of a chat that is cleared stays on the page.
  if (said.id && !items.some((item) => item.id === said.id)) setSaid({ id: 0, text: "" });
  const announcement = useAnnouncement(said.text, said.id);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!busy) send(draft);
  }

  function press(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Not while an input method composes, which Safari says with the code alone.
    const composing = event.nativeEvent.isComposing || event.keyCode === 229;
    if (event.key !== "Enter" || event.shiftKey || composing) return;
    event.preventDefault();
    submit();
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="lg:hidden">{items.length === 0 ? children : above}</div>
      <div role="log" aria-live="off" aria-label={t("log")} className="flex flex-col gap-4">
        {items.map((item) => {
          if (item.role === "user") {
            return (
              <p
                key={item.id}
                className="max-w-[85%] self-end rounded-panel bg-accent-soft px-4 py-3 whitespace-pre-wrap text-accent-soft-ink wrap-anywhere"
              >
                <span className="sr-only">{t("you")}: </span>
                {item.text}
              </p>
            );
          }
          return (
            <div key={item.id} className="flex flex-col gap-3">
              <span className="sr-only">{t("assistant")}:</span>
              {item.parts.map((part, index) =>
                part.type === "text" ? (
                  // Only ever text: no HTML, links or pictures.
                  <p key={index} className="whitespace-pre-wrap wrap-anywhere">
                    {part.text}
                  </p>
                ) : (
                  <Card key={part.id} card={part.card} day={day} />
                ),
              )}
              {item.status === "streaming" && (
                <p className="flex items-center gap-2 text-muted">
                  <Spinner />
                  {t("working")}
                </p>
              )}
              {item.status === "stopped" && (
                <p className="text-sm text-muted">
                  {t("stopped")}
                  {unfinished(item) && ` ${t("maybeChanged")}`}
                </p>
              )}
              {item.note && (
                <p className="text-sm text-muted">
                  {noteOf(item.note)}
                </p>
              )}
              {item.status === "failed" && (
                <Failure
                  answer={item}
                  onRetry={
                    item === last
                      ? () => {
                          retry();
                          field.current?.focus();
                        }
                      : undefined
                  }
                />
              )}
            </div>
          );
        })}
      </div>
      {ended && <FailureMessage failure={t("failure.session_ended")} signedOut />}
      {/* Scrolls with the page, so that it covers no entry of a small screen. */}
      {items.length === 0 && (
        <ul aria-label={t("examples")} className="mt-auto flex flex-wrap gap-2">
          {examples.map((example) => (
            <li key={example}>
              <Button
                variant="soft"
                // Not sent, as one of them would write something.
                onClick={() => {
                  setDraft(t(`example.${example}`));
                  field.current?.focus();
                }}
                className="py-1 text-left font-normal!"
              >
                {t(`example.${example}`)}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {/* At the bottom, also of an empty chat. */}
      <div
        data-composer
        className={`sticky bottom-[calc(var(--bottom-bar-height)+env(safe-area-inset-bottom))] z-5 py-2 md:bottom-0 md:pb-4 ${items.length ? "mt-auto" : ""}`}
      >
        <form
          onSubmit={submit}
          className="flex items-end gap-1 rounded-panel border border-input bg-control-soft p-1.5"
        >
          <textarea
            ref={field}
            rows={1}
            value={draft}
            maxLength={assistantLimits.userText}
            aria-label={t("input")}
            placeholder={t("input")}
            autoComplete="off"
            enterKeyHint="send"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={press}
            className="max-h-40 min-h-12 min-w-0 flex-1 resize-none rounded-control bg-transparent px-2.5 py-3 placeholder:text-muted"
          />
          {items.length > 0 && (
            <Button
              variant="quiet"
              aria-label={t("clear")}
              title={t("clear")}
              onClick={() => {
                clear();
                field.current?.focus();
              }}
              className="mb-0.5 w-11 px-0! text-muted!"
            >
              <Eraser aria-hidden="true" className="size-5" />
            </Button>
          )}
          {/* One button, so that the focus stays on it. */}
          <Button
            aria-label={t(busy ? "stop" : "send")}
            aria-disabled={!busy && !draft.trim()}
            // The input keeps the focus, and a phone its keyboard.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (busy) stop();
              else submit();
              field.current?.focus();
            }}
            className="size-12 shrink-0 px-0!"
          >
            {busy ? (
              <Square aria-hidden="true" className="size-4 fill-current" />
            ) : (
              <ArrowUp aria-hidden="true" className="size-5" />
            )}
          </Button>
        </form>
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
