"use client";

import { CircleAlert, X } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/text-field";
import type { Draft } from "@/features/tasks/draft";
import type { Meta } from "@/features/tasks/types";
import { formatPlainDate, formatPlainTime } from "@/lib/format";
import type { QuickAddRemoval } from "@/lib/quick-add";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import { maxLength, maxTagsPerTask } from "@/lib/task-input";

import { loadParser, type Parser } from "./load-parser";
import { preview, previewRows, type Preview, type Row } from "./preview";
import { setShortcut, shortcutKey, useShortcut } from "./shortcut";
import { listPath, type QuickAdd } from "./use-quick-add";

type QuickAddDialogProps = {
  quickAdd: QuickAdd | undefined;
  /** `undefined` while the projects, tags and time zone are not known yet. */
  meta: Meta | undefined;
  /** How many tasks could not be saved and wait for their dialog. */
  failures: number;
  onClose: () => void;
  onDiscard: () => void;
  onKeep: () => void;
  /** `remaining` ends the removals whose words are gone. */
  onType: (text: string, remaining?: Parser["remaining"]) => void;
  onRemove: (removals: QuickAddRemoval[]) => void;
  onSubmit: (draft: Draft) => void;
  onDetails: (draft: Draft) => void;
  onRetry: () => void;
  onShowFailure: () => void;
};

export function QuickAddDialog({ quickAdd, onClose, ...actions }: QuickAddDialogProps) {
  const t = useTranslations("QuickAdd");
  const field = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      key={quickAdd?.key}
      open={!!quickAdd}
      onClose={onClose}
      title={t("title")}
      initialFocus={field}
    >
      {quickAdd && (
        <QuickAddForm quickAdd={quickAdd} field={field} onClose={onClose} {...actions} />
      )}
    </Dialog>
  );
}

type FormProps = Omit<QuickAddDialogProps, "quickAdd"> & {
  quickAdd: QuickAdd;
  field: React.RefObject<HTMLInputElement | null>;
};

/** After a pause in typing, so that a screen reader is not interrupted by each key. */
function useSettled(text: string, delay = 1_000) {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), delay);
    return () => clearTimeout(timer);
  }, [text, delay]);
  return settled;
}

function useParser(attempt: number) {
  const [state, setState] = useState<Partial<Parser> & { failed?: boolean }>({});
  useEffect(() => {
    let current = true;
    loadParser().then(
      (parser) => current && setState(parser),
      () => current && setState({ failed: true }),
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  return state;
}

/** The rows of the preview in words. */
function useRows(found: Preview | undefined, meta: Meta | undefined) {
  const t = useTranslations("QuickAdd");
  const tasks = useTranslations("Tasks");
  const words = useTranslations("Recurrence");
  const locale = useLocale();
  if (!found || !meta) return [];

  function inWords({ kind, value, isNew }: Row): { label: string; value: string; note?: string } {
    switch (kind) {
      case "date": {
        const options = {
          weekday: "short",
          day: "numeric",
          month: "long",
          year: "numeric",
        } as const;
        return { label: tasks("field.dueDate"), value: formatPlainDate(value, { locale, options }) };
      }
      case "time":
        return { label: tasks("field.dueTime"), value: formatPlainTime(value, { locale }) };
      case "repeat": {
        const rule = describeRule(value, found!.result.dueDate);
        const text = rule ? recurrenceText(rule, words, locale) : value;
        return { label: tasks("field.repeat"), value: text };
      }
      case "priority":
        return {
          label: tasks("field.priority"),
          value: tasks(`priority.${found!.draft.priority}`),
        };
      case "project":
        return { label: tasks("field.project"), value: value || tasks("inbox") };
      case "tag":
        return { label: t("tag"), value, note: isNew ? t("newTag") : undefined };
    }
  }

  return previewRows(found, meta).map((row) => ({
    ...inWords(row),
    kind: row.kind,
    removals: row.removals,
  }));
}

function QuickAddForm(props: FormProps) {
  const { quickAdd, meta, failures, field } = props;
  const t = useTranslations("QuickAdd");
  const tasks = useTranslations("Tasks");
  const id = useId();
  const keepButton = useRef<HTMLButtonElement>(null);
  const shortcut = useShortcut();
  const [attempt, setAttempt] = useState(0);
  const parser = useParser(attempt);
  // Shown after an attempt to save.
  const [tried, setTried] = useState<string>();
  const { text, confirming, sent, unavailable } = quickAdd;
  const typed = !!text.trim();

  const found =
    parser.parse && meta
      ? preview(quickAdd, {
          parse: parser.parse,
          timeZone: meta.timeZone,
          projects: meta.projects,
          tags: meta.tags,
          openProject: quickAdd.openProject,
        })
      : undefined;
  const rows = useRows(found, meta);
  const problem = found?.error;
  // A blank field is only an error once the user has tried to save it.
  const error = problem && (typed || tried !== undefined) ? problem : undefined;
  const waiting = !found && tried === text && typed;

  const spoken = useSettled(
    typed
      ? [
          ...rows.map((row) => `${row.label} ${row.value}${row.note ? ` ${row.note}` : ""}`),
          found?.unknownProject && t("unknownProject", { name: found.unknownProject.name }),
        ]
          .filter(Boolean)
          .join(", ")
      : "",
  );

  useEffect(() => {
    if (confirming) keepButton.current?.focus();
  }, [confirming]);

  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(text);
    if (!found || found.error) return field.current?.focus();
    props.onSubmit(found.draft);
    setTried(undefined);
    field.current?.focus();
  }

  const errorText = error
    ? tasks(`error.${error}`, {
        max: error === "tooManyTags" ? maxTagsPerTask : maxLength.title,
      })
    : undefined;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <TextField
        ref={field}
        label={t("field")}
        hint={t("hint", { examples: t("examples") })}
        error={errorText}
        value={text}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(event) => props.onType(event.target.value, parser.remaining)}
      />

      {typed && found && (
        <section aria-labelledby={`${id}-preview`} className="flex flex-col gap-1">
          <h3 id={`${id}-preview`} className="font-medium">
            {t("preview")}
          </h3>
          <dl>
            <PreviewRow label={tasks("field.title")} value={found.result.title} />
            {rows.map((row, index) => (
              <PreviewRow
                key={`${row.kind} ${index}`}
                label={row.label}
                value={row.value}
                note={row.note}
              >
                {row.removals.length > 0 && (
                  <Button
                    variant="quiet"
                    aria-label={t("remove", { part: `${row.label} ${row.value}` })}
                    onClick={() => {
                      props.onRemove(row.removals);
                      // The button goes away.
                      field.current?.focus();
                    }}
                    className="px-0!"
                  >
                    <X aria-hidden="true" className="size-5" />
                  </Button>
                )}
              </PreviewRow>
            ))}
          </dl>
          {found.unknownProject && (
            <p className="text-sm break-words text-danger-ink">
              {t(found.unknownProject.archived ? "archivedProject" : "unknownProject", {
                name: found.unknownProject.name,
              })}
            </p>
          )}
        </section>
      )}
      <p role="status" className="sr-only">
        {spoken && t("recognised", { parts: spoken })}
      </p>
      {!typed && meta && (
        <p className="text-sm break-words text-muted">
          {t("goesTo", {
            name:
              meta.projects.find((other) => other.id === quickAdd.openProject)?.name ??
              tasks("inbox"),
          })}
        </p>
      )}

      {(unavailable && !meta) || parser.failed ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p>
            {t(unavailable === "signed_out" ? "signedOut" : "unavailable")}{" "}
            {unavailable === "signed_out" && (
              <a href="/login" target="_blank" rel="noopener" className="font-semibold underline">
                {tasks("loginAgain")}
              </a>
            )}
          </p>
          <Button
            variant="secondary"
            onClick={() => {
              setAttempt((value) => value + 1);
              props.onRetry();
              field.current?.focus();
            }}
          >
            {tasks("retry")}
          </Button>
        </div>
      ) : (
        waiting && <p role="status">{t("stillLoading")}</p>
      )}

      {failures > 0 && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-control border border-danger-ink p-3">
          <p className="flex gap-2">
            <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger-ink" />
            {t("failures", { count: failures })}
          </p>
          <Button variant="secondary" onClick={props.onShowFailure}>
            {t("showFailure")}
          </Button>
        </div>
      )}

      {sent && (
        <p className="text-sm break-words">
          {t(sent.created ? "created" : "sending", { title: sent.title })}{" "}
          {sent.created && (
            <Link
              href={listPath(sent.projectId)}
              // Closing would lose what was typed since.
              onClick={typed ? undefined : props.onDiscard}
              className="inline-flex min-h-11 items-center font-semibold underline"
            >
              {t("showList")}
            </Link>
          )}
        </p>
      )}

      {confirming ? (
        <div role="group" aria-labelledby={`${id}-discard`} className="flex flex-col gap-2">
          <p id={`${id}-discard`} role="alert" className="font-semibold">
            {tasks("discardQuestion")}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button ref={keepButton} variant="secondary" onClick={props.onKeep}>
              {tasks("keepEditing")}
            </Button>
            <Button variant="danger" onClick={props.onDiscard}>
              {tasks("discard")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            variant="secondary"
            aria-disabled={!found}
            onClick={() => found && props.onDetails(found.draft)}
          >
            {t("details")}
          </Button>
          <Button type="submit">{t("add")}</Button>
        </div>
      )}

      <label className="hidden min-h-11 items-center gap-3 text-sm text-muted md:flex">
        <input
          type="checkbox"
          checked={shortcut}
          onChange={(event) => setShortcut(event.target.checked)}
          className="size-5 accent-accent"
        />
        {t("shortcut", { key: shortcutKey.toUpperCase() })}
      </label>
    </form>
  );
}

type PreviewRowProps = { label: string; value: string; note?: string; children?: ReactNode };

function PreviewRow({ label, value, note, children }: PreviewRowProps) {
  return (
    <div className="flex min-h-11 items-center gap-3 border-b border-border">
      <dt className="w-24 shrink-0 text-sm text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 py-1 break-words">
        {value}
        {note && <span className="text-sm text-muted"> ({note})</span>}
      </dd>
      {children && <dd>{children}</dd>}
    </div>
  );
}
