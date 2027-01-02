"use client";

// What every feature with changes shares, and what survives navigation inside
// the app: the messages, the versions that this page made itself, the queue of
// requests, and undoing. It sits in the root layout, around the features. The
// login shows none of its messages.
//
// A feature that an undo concerns joins with `useParticipant`. This part knows
// no feature.
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { LiveRegion } from "@/components/ui/live-region";
import { Notification, type NotificationMessage } from "@/components/ui/notification";
import { useUnsaved } from "@/lib/changes/unsaved";

import { ownVersions } from "./own-versions";
import { turns } from "./send-in-turn";
import type { HistorySnapshot } from "./types";
import { useUndo, type Attempt } from "./use-undo";

/** What a feature has to give, so that undoing covers what it shows. */
export type Participant = {
  /** Fields that the request of an undo gets, to say what to send back. */
  ask: () => object;
  /** Takes its own part of the answer. Says whether it was there. */
  take: (parts: Record<string, unknown>) => boolean;
  /** Loads what it shows again, until the server answers. */
  reload: () => Promise<void>;
};

type Changes = {
  /** An error for the one notification of the app. It stays until dismissed. */
  report: (text: string, about?: number, entry?: string, signedOut?: boolean) => void;
  /** Takes back the errors about `entry` up to the change `key`. */
  settle: (entry: string, key: number) => void;
  /** Takes back an error that turned out to be wrong. */
  withdraw: (about: number) => void;
  /**
   * `stays` keeps it until it is dismissed or replaced, or a dialog opens,
   * which removes it. Returns its key.
   */
  inform: (
    text: string,
    link?: NotificationMessage["link"],
    action?: NotificationMessage["action"],
    stays?: boolean,
    also?: NotificationMessage["also"],
  ) => number;
  /** Takes back a message of `inform` that is not true anymore. */
  retract: (key: number) => void;
  /** A message with "Undo", if the change wrote something. */
  undoable: (
    text: string,
    changeId: string | null | undefined,
    title: string,
    link?: NotificationMessage["link"],
    also?: NotificationMessage["also"],
  ) => void;
  /** For screen readers. An empty text takes back the last one. */
  announce: (text: string) => void;
  /** For a dialog elsewhere: what is shown already would cover its buttons. */
  cover: (open: boolean) => void;
  /** A dialog that opens covers the messages of before. */
  quiet: () => void;
  /** A dialog that comes back is not covered by older errors. */
  hush: () => void;
  /** A key for a change, newer than all before it. */
  stamp: () => number;
  /** The newest version of an item that this page made itself. */
  latestVersion: (id: string, seen: number) => number;
  /** Sends a change in its turn and records the versions that it made. */
  sendInTurn: ReturnType<typeof turns>;
  /** The history and undoing, see `useUndo`. */
  history: {
    snapshot: HistorySnapshot | null;
    receive: (snapshot: HistorySnapshot) => void;
    attempts: Record<string, Attempt>;
    /** The changes that were undone since the page was loaded. */
    undone: ReadonlySet<string>;
    /** Those of them whose undo was taken back again. */
    redone: ReadonlySet<string>;
    undo: (
      changeId: string,
      title: string,
      redo?: boolean,
      then?: (done: boolean) => void,
    ) => void;
    showPages: (pages: number) => void;
    dismiss: (changeId: string) => void;
  };
  /**
   * Hears that something may have been taken back, which arrives as lists and
   * not as a change. `ids` are the items that are known to be.
   */
  watchUndo: (listener: (ids: string[]) => void) => () => void;
  /**
   * Something was changed that this page did not send as a change, such as by the
   * assistant: what is shown is read again.
   */
  changedElsewhere: () => Promise<void>;
  /** Returns how to leave. Use `useParticipant`. */
  join: (participant: Participant) => () => void;
  /** Returns how to let go. Use `useHoldErrors`. */
  hold: () => () => void;
  /** Use `useDialogTurn`. */
  ranks: Record<string, number>;
  claim: (part: string, rank: number) => () => void;
};

const Context = createContext<Changes | null>(null);

export function useChanges(): Changes {
  const changes = useContext(Context);
  if (!changes) throw new Error("No ChangesProvider.");
  return changes;
}

/** Makes undoing cover what a feature shows, for as long as it is mounted. */
export function useParticipant(participant: Participant) {
  const { join } = useChanges();
  // Answers arrive later, so they go to the newest functions.
  const latest = useRef(participant);
  useEffect(() => {
    latest.current = participant;
  });
  useEffect(
    () =>
      join({
        ask: () => latest.current.ask(),
        take: (parts) => latest.current.take(parts),
        reload: () => latest.current.reload(),
      }),
    [join],
  );
}

/**
 * Hides older errors while `open`, for a dialog of the caller. Each caller holds
 * for itself. Unlike `cover`, it leaves the messages as they are.
 */
export function useHoldErrors(open: boolean) {
  const { hold } = useChanges();
  // Before the paint, so that no older error shows on top of the dialog.
  useLayoutEffect(() => (open ? hold() : undefined), [open, hold]);
}

/**
 * Whether the dialog of this part may show: the one with the lowest rank does,
 * so that the dialogs of two parts never lie on top of each other.
 */
export function useDialogTurn(part: string, rank: number | undefined): boolean {
  const { ranks, claim } = useChanges();
  useLayoutEffect(
    () => (rank === undefined ? undefined : claim(part, rank)),
    [claim, part, rank],
  );
  return (
    rank !== undefined &&
    Object.entries(ranks).every(([other, theirs]) => other === part || theirs > rank)
  );
}

/** A failed change without a dialog. `about` is the change, `order` when it failed. */
type Problem = {
  about: number;
  order: number;
  /** The item of the change, whose next success settles this. */
  item?: string;
  text: string;
  signedOut: boolean;
  link?: { href: string; text: string };
};

/** A message with a button stays longer, so that there is time to use it. */
const UNDO_DURATION = 10_000;

/** More than these are only counted. */
const SHOWN_PROBLEMS = 3;

export function ChangesProvider({ children }: { children: ReactNode }) {
  // The words for these messages are those of the tasks, which had them first.
  const t = useTranslations("Tasks");
  const historyText = useTranslations("History");
  const onLogin = usePathname() === "/login";
  // Errors stay until they are dismissed, and nothing replaces them.
  const [problems, setProblems] = useState<Problem[]>([]);
  const [info, setInfo] = useState<NotificationMessage & { stays?: boolean }>();
  // While a dialog is open, older errors would only cover its buttons.
  const [quietUntil, setQuietUntil] = useState(0);
  const problemCount = useRef(0);
  useEffect(() => {
    problemCount.current = problems.length;
  }, [problems]);
  const [said, setSaid] = useState({ id: 0, text: "" });
  const counter = useRef(0);
  const nextKey = () => ++counter.current;
  const [versions] = useState(ownVersions);
  const [sendInTurn] = useState(() => turns(versions.record));
  const [undoWatchers] = useState(() => new Set<(ids: string[]) => void>());
  const [watchUndo] = useState(() => (listener: (ids: string[]) => void) => {
    undoWatchers.add(listener);
    return () => void undoWatchers.delete(listener);
  });
  const [participants] = useState(() => new Set<Participant>());
  const [join] = useState(() => (participant: Participant) => {
    participants.add(participant);
    return () => void participants.delete(participant);
  });

  const announce = (text: string) => setSaid({ id: nextKey(), text });
  function report(text: string, about = nextKey(), item?: string, signedOut = false) {
    setProblems((all) => [...all, { about, item, order: nextKey(), text, signedOut }]);
  }
  const withdraw = (about: number) =>
    setProblems((all) => all.filter((problem) => problem.about !== about));
  /** A success settles what went wrong with this item up to the change `key`. */
  const settle = (item: string, key: number) =>
    setProblems((all) => all.filter((p) => p.item !== item || p.about > key));
  function inform(
    text: string,
    link?: NotificationMessage["link"],
    action?: NotificationMessage["action"],
    stays?: boolean,
    also?: NotificationMessage["also"],
  ) {
    const id = nextKey();
    setInfo({ id, text, link, action, stays, also });
    // It waits behind the errors, so say it now.
    if (problemCount.current > 0) announce(text);
    return id;
  }
  const retract = (key: number) =>
    setInfo((current) => (current?.id === key ? undefined : current));
  // A dialog of another part of the app is open.
  const [covered, setCovered] = useState(false);
  // How many dialogs hold back the older errors.
  const [holders, setHolders] = useState(0);
  const [hold] = useState(() => () => {
    setHolders((count) => count + 1);
    return () => setHolders((count) => count - 1);
  });
  // The rank of the dialog that each part of the app wants to show.
  const [ranks, setRanks] = useState<Record<string, number>>({});
  const [claim] = useState(() => (part: string, rank: number) => {
    setRanks((all) => ({ ...all, [part]: rank }));
    return () =>
      setRanks((all) => Object.fromEntries(Object.entries(all).filter(([name]) => name !== part)));
  });
  function cover(open: boolean) {
    setCovered(open);
    if (open) quiet();
  }
  /** A dialog covers the messages of before. */
  function quiet() {
    setQuietUntil(nextKey());
    setInfo(undefined);
  }
  const reloadAll = async () => {
    await Promise.all([...participants].map((each) => each.reload()));
  };
  const history = useUndo({
    ask: () => Object.assign({}, ...[...participants].map((each) => each.ask())),
    // All of them take their part, also after one that found none.
    take: (parts) => [...participants].map((each) => each.take(parts)).every(Boolean),
    reload: reloadAll,
    record: versions.record,
    report: (text, about, signedOut, link) =>
      setProblems((all) => [...all, { about, order: nextKey(), text, signedOut, link }]),
    withdraw,
    inform,
    undone: (ids) => {
      for (const listener of undoWatchers) listener(ids);
    },
    stamp: nextKey,
  });
  function undoable(
    text: string,
    changeId: string | null | undefined,
    title: string,
    link?: NotificationMessage["link"],
    also?: NotificationMessage["also"],
  ) {
    const action = changeId
      ? { text: historyText("undo"), run: () => history.undo(changeId, title) }
      : undefined;
    inform(text, link, action, undefined, also);
  }

  // Leaving the page would lose an undo that is still on its way.
  useUnsaved(history.unsaved);

  const shown = holders > 0 || covered ? problems.filter((problem) => problem.order > quietUntil) : problems;
  const lines = shown.slice(-SHOWN_PROBLEMS).map((problem) => problem.text);
  if (shown.length > SHOWN_PROBLEMS) {
    lines.push(t("notice.more", { count: shown.length - SHOWN_PROBLEMS }));
  }
  const errors: NotificationMessage | null = shown.length
    ? {
        id: `error ${shown.at(-1)!.order} ${shown.length}`,
        text: lines.join("\n"),
        link: shown.some((problem) => problem.signedOut)
          ? { href: "/login", text: t("loginAgain") }
          : shown.map(({ link }) => link && { ...link, here: true }).findLast((link) => link),
      }
    : null;

  const value: Changes = {
    report,
    settle,
    withdraw,
    inform,
    retract,
    undoable,
    announce,
    cover,
    quiet,
    hush: () => setQuietUntil(nextKey()),
    stamp: nextKey,
    latestVersion: versions.latest,
    sendInTurn,
    history,
    watchUndo,
    changedElsewhere: async () => {
      // As after an undo: anything may be different.
      for (const listener of undoWatchers) listener([]);
      await reloadAll();
    },
    join,
    hold,
    ranks,
    claim,
  };

  return (
    <Context value={value}>
      {children}
      <LiveRegion text={said.text} id={said.id} />
      <Notification
        message={onLogin ? null : (errors ?? info ?? null)}
        duration={
          errors ? undefined : info?.stays ? null : info?.action || info?.also ? UNDO_DURATION : undefined
        }
        tone={errors ? "error" : "info"}
        onDismiss={() =>
          errors
            ? setProblems((all) => all.filter((problem) => !shown.includes(problem)))
            : setInfo(undefined)
        }
      />
    </Context>
  );
}
