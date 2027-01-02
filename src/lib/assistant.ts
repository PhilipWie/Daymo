// What the browser and the server of the built-in chat share: the requests, their
// limits, and the events of an answer.
import { z } from "zod";

import type { FocusKind, FocusStatus } from "./focus";
import type { TaskPriority } from "./task-values";

export const assistantLimits = {
  /** Messages of a chat that one request may bring. */
  messages: 40,
  userText: 8_000,
  assistantText: 20_000,
  /** Of all texts of one request together. */
  totalText: 60_000,
  /** Records of tool calls of one answer, and the IDs of one of them. */
  toolRecords: 24,
  recordIds: 50,
  /** Of a request body, in bytes. */
  body: 300_000,
  keyLength: 200,
  modelLength: 200,
  /** Requests to the model for one message. */
  steps: 12,
  callsPerStep: 8,
  /** Calls of one message that may change something. Further ones are not run. */
  writesPerMessage: 20,
  /** Characters sent to the model for one message, over all its steps. */
  sentPerMessage: 600_000,
  /** Characters of the text of one answer. */
  answerText: 20_000,
  cardEntries: 50,
} as const;

const userMessage = z.strictObject({
  role: z.literal("user"),
  text: z.string().min(1).max(assistantLimits.userText),
});

/**
 * What an earlier answer did: the tool and the IDs of the entries of its cards.
 * No titles and no results, so that nothing of it is read as text.
 */
const toolRecord = z.strictObject({
  name: z.string().regex(/^[a-z_]{1,64}$/),
  ids: z.array(z.uuid()).max(assistantLimits.recordIds).optional(),
});

const assistantMessage = z.strictObject({
  role: z.literal("assistant"),
  text: z.string().max(assistantLimits.assistantText),
  tools: z.array(toolRecord).max(assistantLimits.toolRecords).optional(),
});

export const chatRequestSchema = z
  .strictObject({
    messages: z
      .array(z.discriminatedUnion("role", [userMessage, assistantMessage]))
      .min(1)
      .max(assistantLimits.messages),
  })
  .refine(({ messages }) => messages.at(-1)!.role === "user")
  .refine(
    ({ messages }) =>
      messages.reduce((sum, message) => sum + message.text.length, 0) <= assistantLimits.totalText,
  );

export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ChatMessage = ChatRequest["messages"][number];

export const settingsRequestSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("key"),
    // Only what can be in a header, so that no error about one can quote the key.
    key: z
      .string()
      .trim()
      .min(10)
      .max(assistantLimits.keyLength)
      .regex(/^[\x21-\x7e]+$/),
  }),
  z.strictObject({
    type: z.literal("model"),
    model: z
      .string()
      .max(assistantLimits.modelLength)
      .regex(/^[A-Za-z0-9~][A-Za-z0-9._:/~-]*$/),
  }),
  z.strictObject({ type: z.literal("remove") }),
]);

export type SettingsRequest = z.infer<typeof settingsRequestSchema>;

export type AssistantSettings = {
  hasKey: boolean;
  /** The last four characters of the key. */
  last4: string | null;
  model: string | null;
  /** False: the key cannot be decrypted any more and has to be entered again. */
  readable: boolean;
};

/** Prices are in US dollars per token, or null if they vary. */
export type AssistantModel = {
  id: string;
  name: string;
  promptPrice: number | null;
  completionPrice: number | null;
};

export type AssistantErrorKind =
  | "bad_key"
  | "no_credit"
  | "rate_limited"
  | "no_provider"
  | "refused"
  | "timeout"
  | "offline"
  | "unavailable"
  | "too_long"
  /** The session ended while the assistant worked. */
  | "session_ended"
  /** The key was removed or replaced while the assistant worked. */
  | "key_removed"
  /** Something went wrong in Daymo. */
  | "internal";

export type SettingsReply =
  | { status: "ok"; settings: AssistantSettings }
  /** The key was not saved. */
  | { status: "failed"; kind: AssistantErrorKind };

export type ModelsReply =
  | { status: "ok"; models: AssistantModel[] }
  | { status: "failed"; kind: AssistantErrorKind };

/** The `error` of a request for a chat that was not started, with status 409. */
export type ChatRefusal = "no_key" | "key_unreadable" | "no_model" | "busy";

export type CardEntry = {
  id: string;
  title: string;
  /** `YYYY-MM-DD`. Of a repeating task the date that the entry is about. */
  date: string | null;
  /** `HH:MM`. */
  time: string | null;
  lastDate: string | null;
  /** How long it takes, where the tool says it. */
  estimateMinutes: number | null;
  completed: boolean;
  priority: TaskPriority;
  repeats: boolean;
  /** Of a repeating task: completing it names this date. */
  occurrenceDate?: string;
  project: { id: string; name: string } | null;
  version: number;
};

export type ChangeKind = "created" | "updated" | "completed" | "trashed" | "restored";

export type AssistantCard =
  | { type: "entries"; entries: CardEntry[]; total: number }
  | {
      type: "change";
      change: ChangeKind;
      /** For the undo of `/api/history`, in the order made: undo the last one first. */
      changeIds: string[];
      /** Missing for a project, a date of a series that went into the trash, and after an error. */
      entry?: CardEntry;
      project?: { id: string; name: string };
      /**
       * The task that the call was about: with `date` one date of a series,
       * without one all of the task.
       */
      target?: { id: string; date?: string };
      /** The focus timer was changed, which the history cannot take back. */
      timer?: true;
    }
  | {
      type: "focus";
      change: "started" | "stopped";
      /** As above. Starting can also end the session before. */
      changeIds: string[];
      session: {
        id: string;
        kind: FocusKind;
        status: FocusStatus;
        taskId: string | null;
        taskTitle: string | null;
        plannedSeconds: number;
      };
    };

/** One line of the answer of `/api/assistant`, as JSON. */
export type AssistantEvent =
  | { type: "text"; text: string }
  /** `writes`: the tool may change something. */
  | { type: "tool"; status: "started"; id: string; name: string; writes: boolean }
  | {
      type: "tool";
      status: "finished";
      id: string;
      name: string;
      ok: boolean;
      card?: AssistantCard;
    }
  /** `length`: the answer was cut. `step_limit`: its steps or its budget are used up. */
  | { type: "done"; reason: "stop" | "length" | "step_limit" }
  | { type: "error"; kind: AssistantErrorKind };
