// Undoing a change, from the history or from a message. Part of `ChangesProvider`,
// so that it survives navigation, shares the queue and the notification with the
// other changes, and can be offered by every message.
//
// Nothing is shown as undone before the server says so: what an undo does is
// only known there.
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { sharedQueue } from "@/lib/changes/send-queue";
import { isUnknown, newer } from "@/lib/request";

import { sendUndo, type Answer, type Outcome } from "./api";
import { historyPath } from "./paths";
import type { ConflictView, HistorySnapshot } from "./types";

/** Where the undo of one change stands, for its entry in the history. */
export type Attempt =
  | { state: "pending" }
  | { state: "failed"; text: string; signedOut: boolean }
  | { state: "conflict"; items: ConflictView[]; moreItems: number };

type Asked = { changeId: string; title: string; redo: boolean; about: number };
type Message =
  | "done"
  | "nothing"
  | "already"
  | "conflict"
  | "refused"
  | "gone"
  | "rejected"
  | (typeof reasons)[keyof typeof reasons];

type Host = {
  /** What the participants add to the request. */
  ask: () => object;
  /** Hands them their parts of an answer. Says whether each one found its own. */
  take: (parts: Record<string, unknown>) => boolean;
  reload: () => Promise<void>;
  record: (id: string, from: number, to: number) => void;
  report: (
    text: string,
    about: number,
    signedOut: boolean,
    link?: { href: string; text: string },
  ) => void;
  withdraw: (about: number) => void;
  inform: (text: string) => void;
  /** Something may have been taken back, of these items or of others. */
  undone: (ids: string[]) => void;
  stamp: () => number;
};

const reasons = {
  offline: "offline",
  timeout: "timeout",
  server_error: "serverError",
  signed_out: "signedOut",
} as const;

export function useUndo(host: Host) {
  const t = useTranslations("History");
  const onHistory = usePathname() === historyPath;
  // For answers that arrive later, maybe on another page.
  const context = useRef({ t, onHistory, host });
  useEffect(() => {
    context.current = { t, onHistory, host };
  });
  const [snapshot, setSnapshot] = useState<HistorySnapshot | null>(null);
  const [attempts, setAttempts] = useState<Record<string, Attempt>>({});
  // The changes that an undo has taken back, for who offers it beside them.
  const [undone, setUndone] = useState<ReadonlySet<string>>(() => new Set<string>());
  // Those whose undo was taken back again.
  const [redone, setRedone] = useState<ReadonlySet<string>>(() => new Set<string>());
  // By the change that an undo made: what it is about, and what undoing it leaves.
  const [reversals] = useState(() => new Map<string, { origin: string; undone: boolean }>());
  // The number of pages that the history shows.
  const pages = useRef(1);
  // By change: a second click while one is on its way sends nothing.
  const [requests] = useState(() => new Map<string, AbortController>());
  const [waiting] = useState(() => new Set<string>());
  // The error messages that were shown about each change.
  const [errors] = useState(() => new Map<string, number[]>());

  const [receive] = useState(() => (next: HistorySnapshot | undefined) => {
    setSnapshot((current) => newer(current, next));
  });
  const [showPages] = useState(() => (wanted: number) => void (pages.current = wanted));

  const set = (changeId: string, attempt?: Attempt) =>
    setAttempts((all) => {
      const next = { ...all };
      if (attempt) next[changeId] = attempt;
      else delete next[changeId];
      return next;
    });

  /**
   * After an undo of `changeId`, which made `made`: whether the change that it
   * began with is taken back now, also after a redo of a redo.
   */
  function mark(changeId: string, made?: string | null) {
    const { origin, undone } = reversals.get(changeId) ?? { origin: changeId, undone: true };
    if (made) reversals.set(made, { origin, undone: !undone });
    const set = (all: ReadonlySet<string>, has: boolean) => {
      const next = new Set(all);
      if (has) next.add(origin);
      else next.delete(origin);
      return next;
    };
    setUndone((all) => set(all, undone));
    setRedone((all) => set(all, !undone));
  }

  /** What an answer means. `about` is this attempt, for its error message. */
  function settle({ changeId, title, redo, about }: Asked, outcome: Outcome) {
    const { t, onHistory, host } = context.current;
    const link = onHistory ? undefined : { href: historyPath, text: t("show") };
    const say = (key: Message, values?: { reason: string }) =>
      t(`${redo ? "redoNotice" : "notice"}.${key}`, { title, ...values });
    // The history says it at the entry, so only elsewhere is a message needed.
    function fail(text: string, attempt: Attempt, signedOut = false) {
      set(changeId, attempt);
      if (onHistory) return;
      errors.set(changeId, [...(errors.get(changeId) ?? []), about]);
      host.report(text, about, signedOut, link);
    }
    /** It is done, so earlier errors about this change are over. */
    function done(text: string) {
      set(changeId);
      for (const earlier of errors.get(changeId) ?? []) host.withdraw(earlier);
      errors.delete(changeId);
      host.inform(text);
    }
    switch (outcome.status) {
      case "ok":
        mark(changeId, outcome.changeId);
        return done(say(outcome.changeId ? "done" : "nothing"));
      case "already":
        mark(changeId);
        return done(say("already"));
      case "conflict": {
        const { items, moreItems } = outcome;
        return fail(say("conflict"), { state: "conflict", items, moreItems });
      }
      case "refused": {
        const text = say("refused", { reason: outcome.reason });
        return fail(text, { state: "failed", text, signedOut: false });
      }
      case "gone":
      case "rejected": {
        const text = say(outcome.status);
        return fail(text, { state: "failed", text, signedOut: false });
      }
      default: {
        const text = say(reasons[outcome.status]);
        const signedOut = outcome.status === "signed_out";
        return fail(text, { state: "failed", text, signedOut }, signedOut);
      }
    }
  }

  /**
   * `redo` if the change is an undo itself, for the words of the messages.
   * `then` hears whether it is taken back now.
   */
  function undo(changeId: string, title: string, redo = false, then?: (done: boolean) => void) {
    if (waiting.has(changeId)) return then?.(false);
    waiting.add(changeId);
    set(changeId, { state: "pending" });
    const asked = { changeId, title, redo, about: context.current.host.stamp() };

    const request = async (): Promise<Answer> => {
      // An earlier attempt that got no answer must not arrive after this one.
      requests.get(changeId)?.abort();
      const controller = new AbortController();
      requests.set(changeId, controller);
      const answer = await sendUndo(
        { type: "undo", changeId },
        pages.current,
        context.current.host.ask(),
        controller.signal,
      );
      if (requests.get(changeId) === controller) requests.delete(changeId);
      const { outcome } = answer;
      if (outcome.status === "ok") {
        for (const { id, from, to } of outcome.versions) {
          context.current.host.record(id, from, to);
        }
      }
      return answer;
    };
    /** Says whether the participants got all of their parts. */
    const take = ({ history, parts = {}, outcome }: Answer) => {
      receive(history);
      const complete = context.current.host.take(parts);
      const { status } = outcome;
      if (status === "ok") context.current.host.undone(outcome.versions.map(({ id }) => id));
      // It may have been made, by this attempt or an earlier one.
      else if (status === "already" || isUnknown(outcome)) context.current.host.undone([]);
      return complete;
    };
    const arrivedLate = (answer: Answer) => {
      take(answer);
      void context.current.host.reload();
      const { outcome } = answer;
      // Only a definite answer says more than what the user was told.
      if (outcome.status === "signed_out" || isUnknown(outcome)) return;
      context.current.host.withdraw(asked.about);
      settle(asked, outcome);
    };
    void sharedQueue(request, { outcome: { status: "timeout" } } as Answer, arrivedLate).then(
      (answer) => {
        waiting.delete(changeId);
        const complete = take(answer);
        const { outcome } = answer;
        settle(asked, outcome);
        if (isUnknown(outcome) || (outcome.status === "ok" && !complete)) {
          void context.current.host.reload();
        }
        then?.(outcome.status === "ok" || outcome.status === "already");
      },
    );
  }

  return {
    snapshot,
    receive,
    attempts,
    undone,
    redone,
    undo,
    showPages,
    dismiss: (changeId: string) => set(changeId),
    unsaved: Object.values(attempts).some((attempt) => attempt.state === "pending"),
  };
}
