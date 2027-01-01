"use client";

// Quick add at the top of the tasks page, which phones only have as a button, and
// at the top of the Today view on phones.
import { ArrowUp, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useRef } from "react";

import { Button } from "@/components/ui/button";
import { useTasks } from "@/features/tasks/tasks-provider";

import { QuickAddStatus } from "./quick-add-parts";
import { useQuickAddForm } from "./use-quick-add-form";

/** With `forToday`, as on the Today view: a task without a date is due today. */
export function InlineQuickAdd({ forToday }: { forToday?: boolean }) {
  const t = useTranslations("QuickAdd");
  const tasks = useTranslations("Tasks");
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const { quickAdd, open, onLeave, ...actions } = useTasks().inlineQuickAdd;
  const form = useQuickAddForm({ ...actions, quickAdd, field, dueToday: forToday });
  const { typed, found, rows, spoken, errorText, parser } = form;

  const chip = forToday ? "bg-surface" : "bg-control-soft";

  // It is always open where it is seen: also again after its text was discarded.
  // A hidden one loads nothing, until it gets the focus.
  const start = useEffectEvent(() => {
    const input = field.current!;
    if (quickAdd || !(input.checkVisibility?.() ?? true)) return;
    // What was typed before the page was ready is in the field alone.
    const held = input.value;
    open();
    if (held) actions.onType(held);
  });
  useEffect(() => start(), [quickAdd]);
  const leave = useEffectEvent(onLeave);
  useEffect(() => () => leave(), []);

  return (
    <form
      onSubmit={form.submit}
      noValidate
      className={`flex-col gap-2 rounded-card p-3 ${forToday ? "flex bg-control-soft" : "hidden border border-border bg-surface shadow-raised md:flex"}`}
    >
      <div className="flex items-center gap-3">
        <label htmlFor={id} className="sr-only">
          {tasks("newTask")}
        </label>
        <input
          ref={field}
          id={id}
          data-quick-inline
          value={quickAdd?.text ?? ""}
          placeholder={t(forToday ? "todayPlaceholder" : "placeholder")}
          autoComplete="off"
          enterKeyHint="done"
          aria-invalid={errorText ? true : undefined}
          aria-describedby={errorText ? `${id}-error` : undefined}
          onChange={(event) => {
            form.forget();
            actions.onType(event.target.value, parser.remaining);
          }}
          onFocus={() => {
            if (!quickAdd) open();
          }}
          onBlur={form.forget}
          className="min-h-12 min-w-0 flex-1 rounded-chip bg-transparent px-2 text-lg font-medium placeholder:text-muted"
        />
        {forToday ? (
          <Button type="submit" aria-label={t("add")} className="size-12 shrink-0 px-0!">
            <ArrowUp aria-hidden="true" className="size-5" />
          </Button>
        ) : (
          <Button type="submit">{t("add")}</Button>
        )}
      </div>
      {errorText && (
        <p id={`${id}-error`} role="alert" className="px-2 text-sm text-danger-ink">
          {errorText}
        </p>
      )}
      {typed && found && (
        <section aria-label={t("preview")} className="flex flex-col gap-2 px-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">{t("found")}</span>
            {found.result.title && (
              <span className={`min-w-0 rounded-chip px-2.5 py-1 font-medium break-words ${chip}`}>
                {found.result.title}
              </span>
            )}
            {rows.map((row, index) => (
              <span
                key={`${row.kind} ${index}`}
                className={`inline-flex min-h-11 min-w-0 items-center gap-1 rounded-chip px-2.5 font-medium ${row.kind === "date" || row.kind === "time" ? "bg-accent-soft text-accent-soft-ink" : chip}`}
              >
                <span className="min-w-0 break-words">
                  <span className="sr-only">{row.label} </span>
                  {row.value}
                  {row.note && ` (${row.note})`}
                </span>
                {row.removals.length > 0 && (
                  <button
                    type="button"
                    aria-label={t("remove", { part: `${row.label} ${row.value}` })}
                    onClick={() => {
                      actions.onRemove(row.removals);
                      // The button goes away.
                      field.current?.focus();
                    }}
                    className="-mr-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-chip hover:brightness-95"
                  >
                    <X aria-hidden="true" className="size-4" />
                  </button>
                )}
              </span>
            ))}
            <Button variant="quiet" onClick={() => actions.onDetails(form.draft()!)}>
              {t("details")}
            </Button>
          </div>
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
      {quickAdd && (
        <QuickAddStatus
          quickAdd={quickAdd}
          form={form}
          meta={actions.meta}
          failures={actions.failures}
          onDiscard={actions.onDiscard}
          onShowFailure={actions.onShowFailure}
        />
      )}
    </form>
  );
}
