// What the parts of the provider share: the queue of changes and the messages.
export { isUnknown } from "@/lib/request";

import type { NotificationMessage } from "@/components/ui/notification";
import type { NextOccurrence } from "@/server/services/occurrences";

import type { Outcome, TaskRequest } from "./api";
import type { Change } from "./state";
import type { ListKey, Snapshot, State } from "./types";

export type Command = {
  /** Shown at once, on top of what the server sent, until the answer is there. */
  change: Change;
  /** Built when it is its turn, so that it expects the versions of earlier changes. */
  request: () => TaskRequest;
  /** Lists that it touches besides the shown one, which the answer brings too. */
  lists?: ListKey[];
  /** The answer, or `timeout` when the queue has stopped waiting. */
  done: (outcome: Outcome, snapshot?: Snapshot) => void;
  /** An answer that arrived after all. */
  late?: (outcome: Outcome) => void;
};

export type Core = {
  /** Returns a key for this change, for `dismiss`. */
  send: (command: Command) => number;
  nextKey: () => number;
  /** The newest version of an item that this page made itself. */
  latestVersion: (id: string, seen: number) => number;
  /** The newest state, with pending changes. For callbacks. */
  state: () => State;
  /** For screen readers. An empty text takes back the last one. */
  announce: (text: string) => void;
  /** A message that goes away by itself. */
  inform: (text: string, link?: NotificationMessage["link"]) => void;
  /** A message that offers to undo the change, if there was one. */
  undoable: (text: string, changeId: string | null | undefined, title: string) => void;
  /** Says what reopening the task with this title did to its next occurrence. */
  reopenedSeries: (title: string, next: NextOccurrence, changeId?: string | null) => void;
  /** An error that stays until it is dismissed. */
  report: (outcome: Outcome, title: string, about?: number, item?: string) => void;
  dismiss: (about: number) => void;
  explain: (outcome: Outcome, title: string) => string;
  /** A dialog that comes back is not covered by older errors. */
  hush: () => void;
};
