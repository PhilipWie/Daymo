// What both quick add forms share: the dialog and the field at the top of the
// tasks page. Same parser, same state and same saving.
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent, type RefObject } from "react";

import type { Draft } from "@/features/tasks/draft";
import type { Meta } from "@/features/tasks/types";
import { formatPlainDate, formatPlainTime } from "@/lib/format";
import type { QuickAddRemoval } from "@/lib/quick-add";
import { describeRule, recurrenceText } from "@/lib/recurrence/describe";
import { maxLength, maxTagsPerTask } from "@/lib/task-input";
import { useNow } from "@/lib/use-now";

import { loadParser, type Parser } from "./load-parser";
import { preview, previewRows, type Preview, type Row } from "./preview";
import type { QuickAdd } from "./use-quick-add";

export type QuickAddActions = {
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

export type QuickAddFormProps = QuickAddActions & {
  quickAdd: QuickAdd;
  field: RefObject<HTMLInputElement | null>;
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

export function useQuickAddForm(
  props: Omit<QuickAddFormProps, "quickAdd"> & { quickAdd?: QuickAdd; dueToday?: boolean },
) {
  const { meta, field } = props;
  const t = useTranslations("QuickAdd");
  const tasks = useTranslations("Tasks");
  const [attempt, setAttempt] = useState(0);
  const parser = useParser(attempt);
  // Shown after an attempt to save.
  const [tried, setTried] = useState<string>();
  const quickAdd = props.quickAdd;
  const text = quickAdd?.text ?? "";
  const typed = !!text.trim();

  // Moves on while the text stays, for the default date only: what the text
  // names stays as it was typed.
  const now = useNow(quickAdd?.at ?? 0);
  const read = (present: Date) =>
    quickAdd && parser.parse && meta
      ? preview(quickAdd, {
          parse: parser.parse,
          timeZone: meta.timeZone,
          projects: meta.projects,
          tags: meta.tags,
          openProject: quickAdd.openProject,
          dueOn: props.dueToday ? present : undefined,
        })
      : undefined;
  const found = read(now);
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

  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(text);
    // The day of now, also if it has changed since this was shown.
    const sent = read(new Date());
    if (!sent || sent.error) return field.current?.focus();
    props.onSubmit(sent.draft);
    setTried(undefined);
    field.current?.focus();
  }

  const errorText = error
    ? tasks(`error.${error}`, {
        max: error === "tooManyTags" ? maxTagsPerTask : maxLength.title,
      })
    : undefined;

  /** Loads the parser and what the preview needs again. */
  function retry() {
    setAttempt((value) => value + 1);
    props.onRetry();
    field.current?.focus();
  }

  /** The error of an attempt to save goes away until the next one. */
  const forget = () => setTried(undefined);

  /** For "Details", as it would be sent now. */
  const draft = () => read(new Date())?.draft;

  return { parser, typed, found, draft, rows, spoken, errorText, waiting, submit, retry, forget };
}

export type QuickAddFormState = ReturnType<typeof useQuickAddForm>;
