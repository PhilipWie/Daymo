// The chat as the browser holds it, in memory only. Pure functions.
import {
  assistantLimits,
  type AssistantCard,
  type AssistantErrorKind,
  type AssistantEvent,
  type CardEntry,
  type ChatMessage,
  type ChatRefusal,
} from "@/lib/assistant";

/** Why there is no whole answer. `cut_off`: the stream ended without saying so. */
export type ChatFailure = AssistantErrorKind | ChatRefusal | "cut_off" | "rejected";

export type Part =
  | { type: "text"; text: string }
  | { type: "card"; id: number; card: AssistantCard };

export type UserItem = {
  id: number;
  role: "user";
  text: string;
  /** What the request says instead of `text`. */
  sent?: string;
};

export type Answer = {
  id: number;
  role: "assistant";
  /** Text and cards, in the order in which they came. */
  parts: Part[];
  tools: { name: string; ids: string[] }[];
  /** The calls that have started and not finished. */
  running: { id: string; name: string; writes: boolean }[];
  /** A tool that may change something was started. */
  wrote?: boolean;
  /**
   * The connection was lost, so the server may have done more than arrived here.
   */
  lost?: boolean;
  /** A tool event ends a block, as the text of the next step has no separator. */
  closed?: boolean;
  status: "streaming" | "done" | "stopped" | "failed";
  failure?: ChatFailure;
  /** Why an answer that is done is not whole. */
  note?: string;
};

export type Item = UserItem | Answer;

export const newAnswer = (id: number): Answer => ({
  id,
  role: "assistant",
  parts: [],
  tools: [],
  running: [],
  status: "streaming",
});

/** The entry of a card, and that of one date of a series, as one key. */
export const entryKey = ({ id, occurrenceDate, repeats, date }: CardEntry) => {
  const on = occurrenceDate ?? (repeats ? date : null);
  return on ? `${id}@${on}` : id;
};

export const answerText = ({ parts }: Answer) =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");

/** Whether the answer wrote something, which a card says. */
export const hasChanges = ({ parts }: Answer) =>
  parts.some((part) => part.type === "card" && part.card.type !== "entries");

/** Whether a call was still at work that may have changed something. */
export const unfinished = ({ running }: Answer) => running.some(({ writes }) => writes);

function idsOf(card: AssistantCard | undefined): string[] {
  if (card?.type === "entries") return card.entries.map(({ id }) => id);
  if (card?.type === "focus") return card.session.taskId ? [card.session.taskId] : [];
  const id = card?.entry?.id ?? card?.project?.id ?? card?.target?.id;
  return id ? [id] : [];
}

export function applyEvent(answer: Answer, event: AssistantEvent, id: number): Answer {
  switch (event.type) {
    case "text": {
      const last = answer.parts.at(-1);
      const parts: Part[] =
        last?.type === "text" && !answer.closed
          ? [...answer.parts.slice(0, -1), { type: "text", text: last.text + event.text }]
          : [...answer.parts, { type: "text", text: event.text }];
      return { ...answer, parts, closed: false };
    }
    case "tool": {
      const running = answer.running.filter((other) => other.id !== event.id);
      if (event.status === "started") {
        const { id, name, writes } = event;
        return {
          ...answer,
          closed: true,
          running: [...running, { id, name, writes }],
          wrote: answer.wrote || writes,
        };
      }
      const { name, ok, card } = event;
      const ids = [...new Set(idsOf(card))].slice(0, assistantLimits.recordIds);
      return {
        ...answer,
        closed: true,
        running,
        // Also a call that failed after a change, which its card says.
        tools: ok || card ? [...answer.tools, { name, ids }] : answer.tools,
        parts: card ? [...answer.parts, { type: "card", id, card }] : answer.parts,
      };
    }
    case "done":
      return {
        ...answer,
        running: [],
        status: "done",
        note: event.reason === "stop" ? undefined : event.reason,
      };
    case "error":
      return { ...answer, status: "failed", failure: event.kind };
    default:
      // A newer server may say more than this page knows.
      return answer;
  }
}

/** The chat as the next request brings it: the newest messages, within the limits. */
export function requestMessages(items: Item[]): ChatMessage[] {
  let messages = items.map((item): ChatMessage => {
    if (item.role === "user") return { role: "user", text: item.sent ?? item.text };
    // Also what was started and not heard of again: it may have been done.
    const tools = [...item.tools, ...item.running.map(({ name }) => ({ name, ids: [] }))]
      .filter(({ name }) => /^[a-z_]{1,64}$/.test(name))
      .slice(-assistantLimits.toolRecords)
      .map(({ name, ids }) => (ids.length ? { name, ids } : { name }));
    return {
      role: "assistant",
      text: answerText(item).slice(0, assistantLimits.assistantText),
      ...(tools.length && { tools }),
    };
  });
  messages = messages.slice(-assistantLimits.messages);
  const size = () => new TextEncoder().encode(JSON.stringify({ messages })).length;
  const length = () => messages.reduce((sum, message) => sum + message.text.length, 0);
  while (
    messages.length > 1 &&
    // An answer without its question says nothing.
    (messages[0]!.role === "assistant" ||
      length() > assistantLimits.totalText ||
      size() > assistantLimits.body)
  ) {
    messages = messages.slice(1);
  }
  return messages;
}
