// Sends changes in their turn. Each feature shows its own changes as pending;
// what happens to their requests is the same for all.
import { sharedQueue } from "@/lib/changes/send-queue";
import type { ChangedVersion } from "@/server/services/history";

type Sent = { item: string; parent?: string | null; controller: AbortController };

export type Turn<A> = {
  /** The item that the change is about, and the one it belongs to. */
  item: string;
  parent?: string | null;
  /** Called when it is its turn. `signal` ends a request that was given up. */
  request: (signal: AbortSignal) => Promise<A>;
  /** The answer, or `timeout` when the queue has stopped waiting. */
  done: (answer: A) => void;
  /** An answer that arrived after all. */
  late: (answer: A) => void;
};

export function turns(record: (id: string, from: number, to: number) => void) {
  // The unanswered requests, to end those of an item before its next one.
  const requests = new Set<Sent>();
  return function sendInTurn<A extends { outcome: { status: string } }>({
    item,
    parent,
    request,
    done,
    late,
  }: Turn<A>) {
    const attempt = async (): Promise<A> => {
      // An earlier change that got no answer must not arrive after this one: of
      // this item, or of its parent or subtasks, which change each other.
      for (const other of requests) {
        if (other.item === item || other.item === parent || other.parent === item) {
          other.controller.abort();
        }
      }
      const controller = new AbortController();
      const mine = { item, parent, controller };
      requests.add(mine);
      const answer = await request(controller.signal);
      requests.delete(mine);
      const { outcome } = answer;
      if (outcome.status === "ok" && "versions" in outcome) {
        for (const { id, from, to } of outcome.versions as ChangedVersion[]) record(id, from, to);
      }
      return answer;
    };
    const timedOut = { outcome: { status: "timeout" } } as A;
    void sharedQueue(attempt, timedOut, late).then(done);
  };
}
