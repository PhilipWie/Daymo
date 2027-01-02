"use client";

// The chat with the assistant. It lives only here, in the memory of the page: it
// is kept while going through the app and gone after a reload, at the login and
// with the button. Nothing of it is ever put into a storage.
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { useTasks, type Watcher } from "@/features/tasks/tasks-provider";
import type { AssistantCard, AssistantEvent, CardEntry } from "@/lib/assistant";
import { wrote } from "@/lib/request";

import { streamChat } from "./api";
import {
  applyEvent,
  entryKey,
  hasChanges,
  newAnswer,
  requestMessages,
  unfinished,
  type Answer,
  type ChatFailure,
  type Item,
} from "./chat-state";

/** What is known of an entry of a card beyond what its card says. */
export type Known = CardEntry & { gone?: boolean };

type Chat = { items: Item[]; known: Record<string, Known>; ended: boolean };

const empty: Chat = { items: [], known: {}, ended: false };

type Assistant = Chat & {
  draft: string;
  setDraft: (draft: string) => void;
  /** An answer is on its way. */
  busy: boolean;
  send: (text: string) => void;
  /** Sends the last message again, which is not shown a second time. */
  retry: () => void;
  stop: () => void;
  clear: () => void;
};

/** Why the page does not know what the server did. An `error` event says it. */
const unanswered: ChatFailure[] = ["cut_off", "timeout", "offline", "internal"];

/** After this, a write that was on its way is done. */
const SETTLED = 2_000;

/** The entries of all cards so far, as they are known now. */
function entriesOf({ items, known }: Chat): Record<string, Known> {
  const cards = items.flatMap((item) =>
    item.role === "assistant"
      ? item.parts.flatMap((part) => {
          if (part.type !== "card" || part.card.type === "focus") return [];
          const { card } = part;
          return card.type === "entries" ? card.entries : card.entry ? [card.entry] : [];
        })
      : [],
  );
  return { ...Object.fromEntries(cards.map((entry) => [entryKey(entry), entry])), ...known };
}

/** What is known after a new card, which also changes what cards above it show. */
function learned(chat: Chat, card: AssistantCard): Record<string, Known> {
  const next = { ...chat.known };
  if (card.type === "entries") {
    for (const entry of card.entries) next[entryKey(entry)] = entry;
  }
  if (card.type !== "change") return next;
  const { change, entry, target } = card;
  if (entry) next[entryKey(entry)] = { ...entry, gone: change === "trashed" };
  if (!target) return next;
  const { id, date } = target;
  const key = date ? `${id}@${date}` : id;
  for (const [other, old] of Object.entries(entriesOf(chat))) {
    if (other !== key && (date || !other.startsWith(`${id}@`))) continue;
    // A date that is a task of its own by now does not go with its series.
    if (!date && old.id !== id) continue;
    if (change === "trashed") next[other] = { ...old, gone: true };
    else if (change === "restored") next[other] = { ...old, gone: false };
    else if (entry && date) next[other] = { ...entry, gone: false };
    else if (entry && other !== entryKey(entry)) {
      const { title, project, priority, version, completed } = entry;
      // Of a whole series, only its end says something about a date.
      next[other] = { ...old, title, project, priority, version, ...(completed && { completed }) };
    }
  }
  return next;
}

const Context = createContext<Assistant | null>(null);

/** Empties the chat, such as with another key. Nothing outside of its provider. */
export function useClearChat() {
  const assistant = useContext(Context);
  return () => assistant?.clear();
}

export function useAssistant(): Assistant {
  const assistant = useContext(Context);
  if (!assistant) throw new Error("No AssistantProvider.");
  return assistant;
}

export function AssistantProvider({ children }: { children: ReactNode }) {
  const onLogin = usePathname() === "/login";
  const { changedElsewhere, watchUndo } = useChanges();
  const { watch } = useTasks();
  const t = useTranslations("Assistant");
  const [chat, setChat] = useState(empty);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // For what arrives later, and for a second send before the next render.
  const latest = useRef(chat);
  const running = useRef<AbortController>(null);
  const counter = useRef(0);

  const [update] = useState(() => (change: (chat: Chat) => Chat) => {
    latest.current = change(latest.current);
    setChat(latest.current);
  });

  /** The lists, the calendar and the timer read again. */
  function refresh() {
    wrote();
    void changedElsewhere();
  }

  const answerOf = (id: number) =>
    latest.current.items.find((item) => item.id === id) as Answer | undefined;

  function patch(id: number, change: (answer: Answer) => Answer) {
    update((chat) => ({
      ...chat,
      items: chat.items.map((item) => (item.id === id ? change(item as Answer) : item)),
    }));
  }

  /** Ends the answer on its way, which keeps what has arrived. */
  function finish(
    id: number,
    status: "stopped" | "failed",
    failure?: ChatFailure,
    lost = false,
  ) {
    const answer = answerOf(id);
    if (answer?.status !== "streaming") return;
    refreshAfter(answer);
    patch(id, (answer) => ({ ...answer, status, failure, lost }));
  }

  /** What a card says about entries, for the cards above it. */
  function learn(event: AssistantEvent) {
    if (event.type !== "tool" || event.status !== "finished" || !event.card) return;
    const { card } = event;
    update((chat) => ({ ...chat, known: learned(chat, card) }));
    if (card.type !== "entries") refresh();
  }

  /**
   * A write that was on its way may only be done in a moment, so this reads
   * again once more.
   */
  function refreshAfter(answer: Item | undefined) {
    if (answer?.role !== "assistant" || answer.status !== "streaming") return;
    if (!unfinished(answer)) return;
    refresh();
    setTimeout(refresh, SETTLED);
  }

  /** At the end of the session nothing of the chat stays. */
  function forget(ended: boolean) {
    running.current?.abort();
    running.current = null;
    setBusy(false);
    setDraft("");
    update(() => ({ ...empty, ended }));
  }

  async function run(items: Item[]) {
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    const messages = requestMessages(items);
    const id = ++counter.current;
    update((chat) => ({ ...chat, ended: false, items: [...items, newAnswer(id)] }));
    const take = (event: AssistantEvent) => {
      if (controller.signal.aborted) return;
      if (event.type === "error") {
        if (event.kind === "session_ended") return forget(true);
        return finish(id, "failed", event.kind);
      }
      const part = ++counter.current;
      patch(id, (answer) => applyEvent(answer, event, part));
      learn(event);
    };
    const failure = await streamChat(messages, controller.signal, take);
    if (controller.signal.aborted) return;
    running.current = null;
    setBusy(false);
    if (failure === "session_ended") forget(true);
    else if (failure) finish(id, "failed", failure, unanswered.includes(failure));
  }

  function send(text: string) {
    if (running.current || !text.trim()) return;
    setDraft("");
    void run([...latest.current.items, { id: ++counter.current, role: "user", text }]);
  }

  function retry() {
    const { items } = latest.current;
    const answer = items.at(-1);
    if (running.current || answer?.role !== "assistant") return;
    // Nothing can have changed: the same question again, which stays as it is.
    const safe = !answer.wrote && !answer.lost && !hasChanges(answer);
    // Going on, which is safe to ask for again.
    const before = items.at(-2);
    const goesOn = before?.role === "user" && !!before.sent && !answer.parts.length;
    if (safe || (goesOn && !answer.wrote)) return void run(items.slice(0, -1));
    // Not the same question, which would do it again.
    void run([
      ...items.slice(0, -1),
      { ...answer, failure: undefined, status: "done" },
      { id: ++counter.current, role: "user", text: t("goOn"), sent: t("goOnSent") },
    ]);
  }

  function stop() {
    const controller = running.current;
    if (!controller) return;
    running.current = null;
    controller.abort();
    setBusy(false);
    const answer = latest.current.items.at(-1);
    if (answer) finish(answer.id, "stopped");
  }

  // At the login nobody is signed in.
  const leave = useEffectEvent(() => forget(false));
  useEffect(() => {
    // Not within the effect itself, which would render twice in a row.
    if (onLogin) queueMicrotask(leave);
  }, [onLogin]);

  // A change that was made in the app, also one on a card.
  const heard = useEffectEvent<Watcher>((change, outcome) => {
    if (outcome.status !== "ok" || !("id" in change)) return;
    const { type, id } = change;
    if (type !== "complete" && type !== "reopen" && type !== "update" && type !== "trash") return;
    const date = change.occurrenceDate;
    const key = date ? `${id}@${date}` : id;
    const item = (outcome as { item?: { id: string; version: number } }).item;
    update((chat) => {
      if (type === "trash") {
        // With all its dates, if it is a series that went as a whole.
        const all = Object.entries(chat.known).filter(
          ([other, entry]) => other === key || (!date && entry.id === id),
        );
        const gone = all.map(([other, entry]) => [other, { ...entry, gone: true }]);
        return { ...chat, known: { ...chat.known, ...Object.fromEntries(gone) } };
      }
      const known = chat.known[key];
      if (!known) return chat;
      const version = item?.id === id ? item.version : known.version + 1;
      const next: Known = { ...known, version };
      if (type !== "update") next.completed = type === "complete";
      else {
        const { values } = change;
        if (values.title !== undefined) next.title = values.title;
        if (values.dueDate !== undefined) next.date = values.dueDate;
        if (values.dueTime !== undefined) next.time = values.dueTime;
      }
      return { ...chat, known: { ...chat.known, [key]: next } };
    });
  });
  useEffect(() => watch((change, outcome) => heard(change, outcome)), [watch]);
  // What an undo took back is no longer as the chat knows it.
  useEffect(
    () =>
      watchUndo((ids) =>
        update((chat) => ({
          ...chat,
          known: Object.fromEntries(
            Object.entries(chat.known).filter(
              ([key, entry]) => !ids.includes(entry.id) && !ids.includes(key.split("@")[0]!),
            ),
          ),
        })),
      ),
    [watchUndo, update],
  );

  const value: Assistant = {
    ...chat,
    draft,
    setDraft,
    busy,
    send,
    retry,
    stop,
    clear: () => {
      // What was on its way may still change something.
      refreshAfter(latest.current.items.at(-1));
      forget(false);
    },
  };

  return <Context value={value}>{children}</Context>;
}
