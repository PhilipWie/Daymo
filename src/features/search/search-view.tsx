"use client";

// The search of tasks. The address holds the search, so that reloading and going
// back keep it. Typing replaces the entry of the history, after a moment, and a
// choice of a filter or of the sorting adds one.
import { CircleAlert, RotateCcw, Search, SearchX } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { PageHeader } from "@/components/page-header";
import { ListsTitle } from "@/components/shell/lists-title";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { Button } from "@/components/ui/button";
import { cardClass } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { Spinner } from "@/components/ui/spinner";
import { ColorDot } from "@/components/ui/color-dot";
import { findTask } from "@/features/tasks/state";
import { Subtasks } from "@/features/tasks/subtasks";
import { TaskRow } from "@/features/tasks/task-row";
import { useTaskState, useTasks } from "@/features/tasks/tasks-provider";
import type { Snapshot, State } from "@/features/tasks/types";
import { useNow } from "@/lib/use-now";
import { isKnownTimeZone } from "@/lib/due-date";
import { formatNumber } from "@/lib/format";
import {
  emptySearch,
  isReversed,
  parseSearchParams,
  searchLimits,
  toSearchParams,
  withKnownIds,
  type TaskSearch,
} from "@/lib/task-search";

import { SearchFilters, FilterChips } from "./filters";
import { sameEntry, toView, type Entry, type Row } from "./rows";
import { searchPath } from "./types";
import { useResults } from "./use-results";

/** After the last key, before the address and the results follow. */
const TYPING_PAUSE = 300;
/** Before the number of matches is read out, so that typing is not interrupted. */
const SPEAK_PAUSE = 1_000;

type Props = { snapshot: Snapshot; timeZone: string; now: number };

const inAddress = () => parseSearchParams(new URLSearchParams(window.location.search));

/** Tells the entries of the history apart, also those of the same address. */
const ENTRY = "daymoSearch";

/** The entry of the history, and its search. */
const entry = (): Entry => ({
  query: toSearchParams(inAddress()).toString(),
  mark: (window.history.state as Record<string, unknown> | null)?.[ENTRY],
});

/**
 * The search of the address. A choice shows at once: `useSearchParams` follows a
 * moment later, and until then the controls would jump back.
 */
function useAddress() {
  const params = useSearchParams();
  const inUrl = toSearchParams(parseSearchParams(params)).toString();
  const [address, setAddress] = useState({ query: inUrl, seen: inUrl });
  // Changed by us and now there, or by going back or a link.
  if (inUrl !== address.seen) setAddress({ query: inUrl, seen: inUrl });
  // Counts up when the fields are to show the search again.
  const [revision, setRevision] = useState(0);
  const redraw = () => setRevision((number) => number + 1);

  // The entry that is on screen, to compare with the one that is gone back to.
  // Recorded when this view writes it or goes to it, and for a new one from
  // elsewhere, which gets a mark here. Not after every change of the address:
  // after going back, React may render before the listener below runs.
  const shown = useRef<Entry>(null);
  useEffect(() => {
    if (entry().mark !== undefined) return void (shown.current ??= entry());
    const state = window.history.state as Record<string, unknown> | null;
    window.history.replaceState({ ...state, [ENTRY]: crypto.randomUUID() }, "");
    shown.current = entry();
  }, [address.query]);

  // Going back shows at once too. `useSearchParams` alone can miss it: it does
  // not change if it has not caught up with the entry that is left.
  const popped = useEffectEvent(() => {
    if (window.location.pathname !== searchPath) return;
    const now = entry();
    if (!sameEntry(shown.current, now)) redraw();
    shown.current = now;
    setAddress((address) => ({ ...address, query: now.query }));
  });
  useEffect(() => {
    const listener = () => popped();
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, []);

  function write(search: TaskSearch, mode: "push" | "replace") {
    // Not once the user has left, also while the next page is on its way.
    if (window.location.pathname !== searchPath) return;
    const query = toSearchParams(search).toString();
    const url = query ? `${searchPath}?${query}` : searchPath;
    if (url === searchPath + window.location.search) return;
    const mark = mode === "push" ? crypto.randomUUID() : entry().mark;
    // Without the state of Next.js: it then follows, and `useSearchParams` with it.
    window.history[`${mode}State`]({ [ENTRY]: mark }, "", url);
    shown.current = { query, mark };
    setAddress((now) => ({ ...now, query }));
  }

  return { query: address.query, write, revision, redraw };
}

/** The text field. It shows what the user typed, never what was made of it. */
function useSearchField(current: string, write: ReturnType<typeof useAddress>["write"]) {
  const [field, setField] = useState({ text: current, of: current });
  // The search changed by itself, such as by going back: the field follows.
  if (current !== field.of) setField({ text: current, of: current });
  const typed = useRef<string>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(null);

  function cancel() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    typed.current = null;
  }

  /** Writes the search with this text, and keeps the field as it is. */
  function put(search: TaskSearch, mode: "push" | "replace", text?: string) {
    const written = parseSearchParams(toSearchParams(search)).text;
    setField((now) => ({ text: text ?? now.text, of: written }));
    write(search, mode);
  }

  /** Writes what was typed into the address now. */
  function flush() {
    const text = typed.current;
    cancel();
    if (text !== null) put({ ...inAddress(), text }, "replace");
  }

  function type(text: string) {
    cancel();
    typed.current = text;
    setField((now) => ({ ...now, text }));
    timer.current = setTimeout(flush, TYPING_PAUSE);
  }

  /** A choice of the user, with what is in the field. */
  function step(
    values: Partial<TaskSearch>,
    known: (search: TaskSearch) => TaskSearch,
    mode: "push" | "replace" = "push",
  ) {
    cancel();
    put({ ...known(inAddress()), text: field.text, ...values }, mode, values.text);
  }

  const forget = useEffectEvent(cancel);
  useEffect(() => {
    // What was typed for the entry that is left does not belong to the new one.
    const popped = () => forget();
    window.addEventListener("popstate", popped);
    return () => {
      window.removeEventListener("popstate", popped);
      forget();
    };
  }, []);

  const typing = parseSearchParams({ q: field.text }).text !== current;
  return { text: field.text, type, flush, step, typing };
}

export function SearchView({ snapshot, timeZone, now: serverNow }: Props) {
  const t = useTranslations("Search");
  const tasksT = useTranslations("Tasks");
  const locale = useLocale();
  const state = useTaskState(snapshot);
  const { query, write, revision, redraw } = useAddress();
  const asked = parseSearchParams(new URLSearchParams(query));
  const field = useSearchField(asked.text, write);
  const results = useResults(query);
  const { results: shown, stale, failure } = results;
  const now = useNow(serverNow);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const fieldId = useId();

  // Without what no longer exists, which the results name.
  const known = (search: TaskSearch) =>
    withKnownIds(search, {
      projectIds: state.meta.projects.map((project) => project.id),
      tagIds: state.meta.tags.map((tag) => tag.id),
    });
  const search = known(asked);
  const step = (values: Partial<TaskSearch>, mode?: "push" | "replace") => {
    results.cancelOpen();
    field.step(values, known, mode);
  };
  const reset = () => {
    redraw();
    step({ ...emptySearch, due: undefined, dueFrom: undefined, dueTo: undefined });
    input.current?.focus();
  };

  // A new search starts in the field.
  const focusField = useEffectEvent(() => {
    if (!query) input.current?.focus();
  });
  useEffect(() => focusField(), []);

  const count = shown && !stale ? t("matches", { count: shown.total }) : "";
  const dropped = stale ? undefined : shown?.dropped;
  const left =
    dropped && (dropped.projects > 0 || dropped.tags > 0)
      ? t("dropped", { projects: dropped.projects, tags: dropped.tags })
      : "";
  const unapplied = isReversed(search) ? t("reversedRange") : "";

  // Read out only once it has stood for a moment, so that typing is not
  // interrupted, and "searching" only for a search that takes that long.
  const spoken =
    shown && stale ? t(failure ? "staleFailed" : "searching") : [count, left, unapplied].join(" ").trim();
  const [said, setSaid] = useState({ of: "", text: "" });
  const of = `${shown?.key ?? ""} ${stale}`;
  const { typing } = field;
  useEffect(() => {
    if (typing || !spoken) return;
    const timer = setTimeout(() => setSaid({ of, text: spoken }), SPEAK_PAUSE);
    return () => clearTimeout(timer);
  }, [spoken, of, typing]);

  // What happened to a row is said once, and a slow opening after a moment.
  const notes = (shown?.rows ?? []).flatMap((row) => {
    const note = noteOf(row);
    return note ? [{ id: row.hit.id, title: row.hit.title, note }] : [];
  });
  const signature = notes.map(({ id, note }) => `${id}:${note}`).join();
  const [rowSaid, setRowSaid] = useState({ signature: "", noted: [""], text: "" });
  if (signature !== rowSaid.signature) {
    const lines = notes
      .filter(({ id, note }) => !rowSaid.noted.includes(`${id}:${note}`))
      .map(({ title, note }) => t("rowNote", { title, note: t(note) }));
    setRowSaid({
      signature,
      noted: signature.split(","),
      text: lines.length ? lines.join(" ") : notes.length ? rowSaid.text : "",
    });
  }
  const sayOpening = useEffectEvent((id: string) => {
    const row = shown?.rows.find((other) => other.hit.id === id);
    if (!row) return;
    const text = t("rowNote", { title: row.hit.title, note: t("opening") });
    setRowSaid((said) => ({ ...said, text }));
  });
  useEffect(() => {
    const id = results.opening;
    if (!id) return;
    const timer = setTimeout(() => sayOpening(id), SPEAK_PAUSE);
    return () => clearTimeout(timer);
  }, [results.opening]);

  // The last page takes its button away, which may have had the focus.
  const added = useRef<number>(null);
  useEffect(() => {
    const from = added.current;
    // A page with nothing left on it only takes the button away.
    if (from === null || !shown || (shown.rows.length <= from && shown.more)) return;
    added.current = null;
    if (!shown.more && document.activeElement === document.body) {
      const first = Math.min(from, shown.rows.length - 1);
      list.current?.children[first]?.querySelector<HTMLElement>("[data-title]")?.focus();
    }
  }, [shown]);

  /** Where the focus goes once a chip is gone. */
  function chipRemoved(chips: HTMLElement | null, index: number) {
    setTimeout(() => {
      const left = chips?.isConnected ? chips.querySelectorAll("button") : [];
      const next = left[Math.min(index, left.length - 1)] ?? input.current;
      next?.focus();
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const before = window.location.search;
    field.flush();
    // The same search again, to see what has changed.
    if (window.location.search === before) results.retry();
  }

  const tooManyWords = field.text.split(/\s+/).filter(Boolean).length > searchLimits.words;

  return (
    <>
      <PageHeader actions={<HeaderQuickAdd />}>
        <ListsTitle name={t("title")} />
      </PageHeader>
      <form role="search" onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={fieldId} className="text-sm font-medium">
            {t("label")}
          </label>
          <div className="relative">
            <Search aria-hidden="true" className="absolute top-3.5 left-3.5 size-5 text-muted" />
            <input
              ref={input}
              id={fieldId}
              type="search"
              value={field.text}
              maxLength={searchLimits.textLength}
              autoComplete="off"
              enterKeyHint="search"
              aria-describedby={tooManyWords ? `${fieldId}-words` : undefined}
              onFocus={results.cancelOpen}
              onChange={(event) => {
                results.cancelOpen();
                field.type(event.target.value);
              }}
              // Before a link or another field takes over.
              onBlur={field.flush}
              className="min-h-12 w-full rounded-card border border-input bg-surface pr-3 pl-11 text-lg font-medium shadow-card"
            />
          </div>
          {tooManyWords && (
            <p id={`${fieldId}-words`} role="status" className="text-sm text-muted">
              {t("tooManyWords", { count: searchLimits.words })}
            </p>
          )}
        </div>
        <SearchFilters search={search} meta={state.meta} onStep={step} revision={revision} />
        <FilterChips
          search={search}
          meta={state.meta}
          onStep={(values) => {
            redraw();
            step(values);
          }}
          onRemoved={chipRemoved}
        />
      </form>

      {left && <p className="mt-3 rounded-control border border-input bg-surface p-3">{left}</p>}
      {!isKnownTimeZone(timeZone) && (
        <p className="mt-3">{tasksT("unknownZone", { zone: timeZone })}</p>
      )}

      <div className="mt-4 flex min-h-11 flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-muted">
          {shown && stale ? (
            <>
              {failure ? (
                <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger-ink" />
              ) : (
                <Spinner />
              )}
              {t(failure ? "staleFailed" : "stale")}
            </>
          ) : (
            count
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {shown && stale && failure && (
            <Button variant="secondary" onClick={results.retry}>
              {t("retry")}
            </Button>
          )}
          {query && (
            <Button variant="quiet" onClick={reset}>
              <RotateCcw aria-hidden="true" className="size-4" />
              {t("reset")}
            </Button>
          )}
        </div>
      </div>
      <p role="status" className="sr-only">
        {said.of === of ? said.text : ""}
      </p>
      <p role="status" className="sr-only">
        {rowSaid.text}
      </p>

      {!shown ? (
        failure ? (
          <ErrorState
            title={t("errorTitle")}
            description={t(`failed.${failure}`)}
            action={
              failure === "signed_out" ? (
                <a href="/login" target="_blank" rel="noopener" className="font-semibold underline">
                  {tasksT("loginAgain")}
                </a>
              ) : (
                <Button onClick={results.retry}>{t("retry")}</Button>
              )
            }
          />
        ) : (
          <LoadingState />
        )
      ) : shown.rows.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title={t("emptyTitle")}
          description={t(query ? "emptyDescription" : "emptyAll")}
          action={
            query ? (
              <Button variant="secondary" onClick={reset}>
                {t("reset")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul
            ref={list}
            aria-label={t("results")}
            aria-busy={stale || undefined}
            className={`${cardClass} ${stale ? "border border-dashed border-input max-md:border-input" : ""}`}
          >
            {shown.rows.map((row) => (
              <ResultRow
                key={row.hit.id}
                row={row}
                state={state}
                now={now}
                timeZone={timeZone}
                opening={results.opening === row.hit.id}
                onOpen={results.open}
              />
            ))}
          </ul>
          {shown.more && !stale && (
            <Button
              variant="secondary"
              pending={results.loadingMore}
              onClick={() => {
                added.current = shown.rows.length;
                results.loadMore();
              }}
              className="mt-4"
            >
              {t("showMore", { count: formatNumber(shown.rows.length, { locale }) })}
            </Button>
          )}
        </>
      )}
    </>
  );
}

/** What a row says about its task, as a message key. */
function noteOf(row: Row): "inTrash" | "unsure" | "noLongerMatches" | undefined {
  if (row.gone) return "inTrash";
  if (row.unsure) return "unsure";
  if (!row.matches) return "noLongerMatches";
}

type ResultRowProps = {
  row: Row;
  state: State;
  now: Date;
  timeZone: string;
  opening: boolean;
  onOpen: (id: string, title: string) => void;
};

/** The row of the task lists, with where the task is and what happened to it. */
function ResultRow({ row, state, now, timeZone, opening, onOpen }: ResultRowProps) {
  const t = useTranslations("Search");
  const tasksT = useTranslations("Tasks");
  const { toggle, subtasks } = useTasks();
  const { announce } = useChanges();
  const task = toView(row);
  const noteId = useId();
  const project = state.meta.projects.find((other) => other.id === task.projectId);
  // What was typed for subtasks in the dialog, or could not be added.
  const add = subtasks.adds[task.id];
  const stored = add?.text || add?.failed.length ? findTask(state.lists, task.id)?.task : undefined;

  const key = opening ? "opening" : noteOf(row);
  const note = key && t(key);

  return (
    <TaskRow
      task={task}
      now={now}
      timeZone={timeZone}
      tags={state.meta.tags}
      color={project?.color}
      expanded={false}
      onExpand={() => {}}
      onMove={() => {}}
      onToggle={toggle}
      // Rows show no subtasks of their own.
      onToggleSubtask={(_, subtask) => toggle(subtask)}
      onOpen={() => onOpen(task.id, task.title)}
      announce={announce}
      describedBy={note ? noteId : undefined}
      context={
        <>
          <span className="inline-flex min-w-0 items-center gap-1">
            {project && <ColorDot color={project.color} />}
            <span className="sr-only">{t("projectPrefix")}</span>
            <span className="min-w-0 break-words">
              {task.projectId ? (project?.name ?? tasksT("unknownProject")) : tasksT("inbox")}
            </span>
          </span>
          {row.hit.parent && (
            <span className="min-w-0 break-words">
              {t("subtaskOf", { title: row.hit.parent.title })}
            </span>
          )}
        </>
      }
      note={
        <>
          {note && (
            <p id={noteId} className="px-2 pb-1 text-sm font-medium">
              {note}
            </p>
          )}
          {stored && <Subtasks task={stored} color={project?.color} />}
        </>
      }
    />
  );
}
