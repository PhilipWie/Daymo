// What the history sends to the browser and gets back, already in the words of
// the user. Imported by server and client code.
import type { Snapshot } from "@/features/tasks/types";
import type { ChangedVersion } from "@/server/services/history";

export type FieldView = {
  label: string;
  /** Missing for an item that the change created. */
  before?: string;
  /** Missing for an item that the change removed. */
  after?: string;
};

export type ItemView = {
  id: string;
  /** What happened to it, with its title. */
  text: string;
  fields: FieldView[];
};

export type EntryView = {
  changeId: string;
  /** What happened, in one sentence. */
  text: string;
  /** The title or name that it is mainly about. */
  title: string;
  /** ISO 8601. */
  createdAt: string;
  /** The day of it for the user, `YYYY-MM-DD`, and in words as a full date. */
  day: string;
  dayLabel: string;
  /** The time of day, in their language and time zone. */
  timeLabel: string;
  actor: string;
  actorKind: "ui" | "mcp" | "system";
  items: ItemView[];
  /** Items of the change that are not listed. */
  moreItems: number;
  /** Set if this change is an undo. */
  undoOf: { changeId: string; label: string } | null;
  /** The change that undid this one. */
  undoneBy: string | null;
  /** `changed` can still be tried: the answer says what stands against it. */
  undo: { state: "possible" | "changed" } | { state: "never"; reason: string } | { state: "done" };
};

/** The newest `pages` of the history as the server had them at `readAt`. */
export type HistorySnapshot = {
  readAt: number;
  pages: number;
  /** Of the user, to tell which day is today. */
  timeZone: string;
  entries: EntryView[];
  hasMore: boolean;
  /** There are older changes than the last page that can be asked for. */
  cutOff: boolean;
};

export const pageSize = 30;
export const maxPages = 100;

/** Anything else than a number of pages means the first one. */
export function parsePages(value: unknown): number {
  const pages = Number(value);
  return Number.isInteger(pages) && pages > 1 ? Math.min(pages, maxPages) : 1;
}

export type ConflictView = {
  id: string;
  title: string;
  fields: { label: string; written: string; current: string }[];
  /** Says that the item changed, if no field can tell how. */
  note?: string;
};

export type UndoView =
  /** `changeId` is the undo, null if there was nothing left to write. */
  | { status: "ok"; changeId: string | null; versions: ChangedVersion[] }
  /** Undone before, maybe by an attempt without an answer. */
  | { status: "already" }
  | { status: "refused"; reason: string }
  | { status: "conflict"; items: ConflictView[]; moreItems: number }
  | { status: "gone" }
  | { status: "rejected" };

export type UndoRequest = { type: "undo"; changeId: string };

/** What the server answers to an undo, with what it looks like afterwards. */
export type UndoReply = {
  result: UndoView;
  history?: HistorySnapshot;
  tasks?: Snapshot;
};
