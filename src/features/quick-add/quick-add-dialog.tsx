"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/text-field";

import { QuickAddStatus } from "./quick-add-parts";
import { setShortcut, shortcutKey, useShortcut } from "./shortcut";
import { useQuickAddForm, type QuickAddActions, type QuickAddFormProps } from "./use-quick-add-form";
import type { QuickAdd } from "./use-quick-add";

type QuickAddDialogProps = QuickAddActions & { quickAdd: QuickAdd | undefined };

export function QuickAddDialog({ quickAdd, onClose, ...actions }: QuickAddDialogProps) {
  const t = useTranslations("QuickAdd");
  const field = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      key={quickAdd?.key}
      open={!!quickAdd}
      onClose={onClose}
      onDismiss={actions.onDiscard}
      title={t("title")}
      initialFocus={field}
    >
      {quickAdd && (
        <QuickAddForm quickAdd={quickAdd} field={field} onClose={onClose} {...actions} />
      )}
    </Dialog>
  );
}

function QuickAddForm(props: QuickAddFormProps) {
  const { quickAdd, meta, field } = props;
  const t = useTranslations("QuickAdd");
  const tasks = useTranslations("Tasks");
  const id = useId();
  const keepButton = useRef<HTMLButtonElement>(null);
  const shortcut = useShortcut();
  const form = useQuickAddForm(props);
  const { parser, typed, found, rows, spoken, errorText, submit } = form;
  const { text, confirming } = quickAdd;

  useEffect(() => {
    if (confirming) keepButton.current?.focus();
  }, [confirming]);

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <TextField
        ref={field}
        label={t("field")}
        hint={t("hint", { examples: t("examples") })}
        // Read out, as the focus is in the field already when it appears.
        error={errorText && <span role="alert">{errorText}</span>}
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

      <QuickAddStatus
        quickAdd={quickAdd}
        form={form}
        meta={meta}
        failures={props.failures}
        onDiscard={props.onDiscard}
        onShowFailure={props.onShowFailure}
      />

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
