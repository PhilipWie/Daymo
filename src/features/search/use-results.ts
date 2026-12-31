// The results of the search view. Only the answer to the newest search is shown,
// the older results stay until it is there, and a change of a task is followed
// up for the rows on screen. See `rows.ts`.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { useTasks } from "@/features/tasks/tasks-provider";
import { useReload } from "@/lib/changes/use-reload";
import { isUnknown, type Failure } from "@/lib/request";
import { searchLimits } from "@/lib/task-search";

import { ask } from "./api";
import {
  affectedBy,
  append,
  applyRecheck,
  applyToRows,
  filtersChanged,
  moreAfterRecheck,
  occurrenceRows,
  toAsk,
  toRow,
  type Row,
} from "./rows";
import type { Dropped } from "./types";

export type Results = {
  /** The search that these rows answer, with the number of the attempt. */
  key: string;
  query: string;
  rows: Row[];
  total: number;
  more: boolean;
  dropped: Dropped;
};

/** Makes what waits for the number so far out of date. */
const next = (counter: { current: number }) => ++counter.current;

/** Settles the message about a failed search. */
const message = "search";

export function useResults(query: string) {
  const t = useTranslations("Search");
  const { watch, pending, receive, openTask } = useTasks();
  const { watchUndo, report, settle, stamp } = useChanges();
  // Counts up to run the same search again.
  const [attempt, setAttempt] = useState(0);
  const key = `${attempt} ${query}`;
  const [results, setResults] = useState<Results>();
  const [failed, setFailed] = useState<{ key: string; status: Failure["status"] }>();
  const [loadingMore, setLoadingMore] = useState<string>();
  const [opening, setOpening] = useState<string>();

  // What answers need when they arrive, which may be long after their request.
  const latest = useRef(results);
  const searches = useRef(0);
  const opens = useRef(0);
  const mounted = useRef(true);
  /** Tasks to ask about, with the time of their last change. */
  const changed = useRef(new Map<string, number>());

  /** New tasks that are not among the rows yet. */
  const created = useRef(new Set<string>());

  function update(change: (current: Results | undefined) => Results | undefined) {
    latest.current = change(latest.current);
    setResults(latest.current);
  }
  const updateRows = (change: (rows: Row[]) => Row[]) =>
    update((current) => current && { ...current, rows: change(current.rows) });

  /** Runs the search again, which says what it leaves out. */
  function searchAgain() {
    changed.current.clear();
    setAttempt((number) => number + 1);
  }

  const recheck = useReload(async () => {
    const current = latest.current;
    const ids = [...changed.current.keys()].slice(0, searchLimits.recheck);
    if (!mounted.current || !current || ids.length === 0) return true;
    const search = searches.current;
    const sent = stamp();
    const reply = await ask({ type: "recheck", query: current.query, ids });
    if ("status" in reply) return reply.status === "signed_out";
    // A newer search is on its way: ask again for what it shows.
    if (search !== searches.current) return false;
    receive(reply.snapshot);
    if (filtersChanged(reply.dropped, current.dropped)) {
      searchAgain();
      return true;
    }
    // Not about what was changed again since the question.
    const answered = ids.filter((id) => (changed.current.get(id) ?? 0) < sent);
    for (const id of answered) changed.current.delete(id);
    update((shown) => {
      if (!shown) return shown;
      const rows = applyRecheck(shown.rows, answered, reply, created.current);
      const more = moreAfterRecheck(shown.more, rows, reply.total);
      return { ...shown, rows, total: reply.total, more };
    });
    for (const id of answered) created.current.delete(id);
    return changed.current.size === 0;
  });

  const run = useRef<(key: string, query: string, cancel: AbortSignal) => void>(null);
  useEffect(() => {
    run.current = async (wanted, text, cancel) => {
      const search = next(searches);
      const sent = stamp();
      const reply = await ask({ type: "search", query: text, shown: [] }, cancel);
      // Never the answer to an older search, however late it comes.
      if (search !== searches.current) return;
      if ("status" in reply) {
        setFailed({ key: wanted, status: reply.status });
        // Without older results the page itself says it.
        if (latest.current) {
          report(t(`failed.${reply.status}`), sent, message, reply.status === "signed_out");
        }
        return;
      }
      receive(reply.snapshot);
      settle(message, stamp());
      setFailed(undefined);
      update(() => ({
        key: wanted,
        query: text,
        rows: reply.items.map(toRow),
        total: reply.total,
        more: reply.nextOffset !== null,
        dropped: reply.dropped,
      }));
      // A change that was answered while the search was on its way may be missing.
      for (const [id, time] of changed.current) if (time < sent) changed.current.delete(id);
      // What this search found or left out is settled.
      for (const id of created.current) if (!changed.current.has(id)) created.current.delete(id);
      if (changed.current.size > 0) void recheck();
    };
  });

  useEffect(() => {
    // What the user asked to see is no longer what they asked for last.
    next(opens);
    const controller = new AbortController();
    run.current!(key, query, controller.signal);
    return () => {
      next(searches);
      controller.abort();
    };
  }, [key, query]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      next(opens);
    };
  }, []);

  const follow = useRef<Parameters<typeof watch>[0]>(null);
  useEffect(() => {
    follow.current = (change, outcome) => {
      const rows = latest.current?.rows ?? [];
      if (change.type === "create" && !change.task.parentId) created.current.add(change.task.id);
      const next = outcome.status === "ok" ? outcome.nextOccurrence?.id : undefined;
      const ids = [...affectedBy(rows, change), ...occurrenceRows(rows, next)];
      const unknownReopen = change.type === "reopen" && isUnknown(outcome);
      const asked = toAsk(rows, ids, unknownReopen, searchLimits.recheck);
      if (outcome.status === "ok") updateRows((all) => applyToRows(all, change));
      else if (isUnknown(outcome)) {
        updateRows((all) =>
          all.map((row) => (ids.includes(row.hit.id) ? { ...row, unsure: true } : row)),
        );
      }
      for (const id of asked) changed.current.set(id, stamp());
      void recheck();
    };
  });
  useEffect(() => watch((change, outcome) => follow.current!(change, outcome)), [watch]);

  // An undo does not say which rows it touched, such as the subtasks of a task:
  // ask about all of them.
  const followUndo = useRef<(ids: string[]) => void>(null);
  useEffect(() => {
    followUndo.current = (ids) => {
      const rows = latest.current?.rows ?? [];
      for (const id of toAsk(rows, ids, true, searchLimits.recheck)) {
        changed.current.set(id, stamp());
      }
      void recheck();
    };
  });
  useEffect(() => watchUndo((ids) => followUndo.current!(ids)), [watchUndo]);

  // Changes that are still on their way show at once, as in the lists.
  const rows = results && pending.reduce((all, { change }) => applyToRows(all, change), results.rows);

  async function sendForMore(key: string) {
    const current = latest.current;
    if (current?.key !== key) return setLoadingMore(undefined);
    const search = searches.current;
    const sent = stamp();
    // What is on screen is left out, so that nothing is skipped or comes twice,
    // wherever a change has moved it.
    const reply = await ask({
      type: "search",
      query: current.query,
      shown: current.rows.map((row) => row.hit.id),
    });
    setLoadingMore(undefined);
    if (search !== searches.current) return;
    if ("status" in reply) {
      return report(t(`failed.${reply.status}`), sent, message, reply.status === "signed_out");
    }
    receive(reply.snapshot);
    settle(message, stamp());
    // Not a page of another search below the rows of this one.
    if (filtersChanged(reply.dropped, current.dropped)) return searchAgain();
    update(
      (shown) =>
        shown && {
          ...shown,
          rows: append(shown.rows, reply.items),
          total: reply.total,
          more: reply.nextOffset !== null,
        },
    );
  }

  // The next page is asked for once no change of this page is on its way, so
  // that it is what follows from them.
  const more = useRef<typeof sendForMore>(null);
  useEffect(() => {
    more.current = sendForMore;
  });
  const waitingFor = useRef<string>(null);
  const idle = pending.length === 0;
  useEffect(() => {
    const key = waitingFor.current;
    if (!idle || key === null) return;
    waitingFor.current = null;
    void more.current!(key);
  }, [idle, loadingMore]);

  function loadMore() {
    const current = latest.current;
    if (!current || loadingMore === current.key) return;
    waitingFor.current = current.key;
    setLoadingMore(current.key);
  }

  /** Loads all of a task and opens it, unless the user has moved on meanwhile. */
  async function open(id: string, title: string) {
    const mine = next(opens);
    const sent = stamp();
    setOpening(id);
    const reply = await ask({ type: "task", id });
    if (mine !== opens.current) return setOpening((now) => (now === id ? undefined : now));
    setOpening(undefined);
    if ("status" in reply) {
      const text = t(`notOpened.${reply.status}`, { title });
      return report(text, sent, id, reply.status === "signed_out");
    }
    settle(id, stamp());
    receive(reply.snapshot);
    if (reply.task) return openTask(reply.task);
    report(t("gone", { title }), sent, id);
    changed.current.set(id, stamp());
    void recheck();
  }

  return {
    results: results && { ...results, rows: rows! },
    /** The rows answer an older search than the one in the address. */
    stale: !!results && results.key !== key,
    /** Why the search in the address has no results. */
    failure: failed?.key === key ? failed.status : undefined,
    retry: () => setAttempt((number) => number + 1),
    loadMore,
    loadingMore: !!results && loadingMore === results.key,
    open,
    opening,
    /** The user turned to something else: a task that is still loading stays closed. */
    cancelOpen: () => {
      next(opens);
      setOpening(undefined);
    },
  };
}
