"use client";

// Plans a task, and moves or removes a time block. The input and what happens to
// it are in `use-block-editor.ts`.
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, type FormEvent } from "react";

import { useHoldErrors } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DiscardQuestion } from "@/components/ui/discard-question";
import { FailureMessage } from "@/components/ui/failure-message";
import { TextField } from "@/components/ui/text-field";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { today } from "@/lib/due-date";
import { formatDateTime, formatTime } from "@/lib/format";

import { blockTimes, type BlockDraft } from "./draft";
import { usePlannedText } from "./planned-time";
import type { BlockEditor, useBlockEditor } from "./use-block-editor";

type Editors = ReturnType<typeof useBlockEditor>;

const quickMinutes = [15, 30, 45, 60, 90];

type Props = {
  editors: Editors;
  /** While the input waits, for example behind another dialog. */
  hidden: boolean;
  onOpenTask: (editor: BlockEditor) => void;
};

export function BlockFormDialog({ editors, hidden, onOpenTask }: Props) {
  const t = useTranslations("Planning");
  const editor = hidden ? undefined : editors.editor;
  useHoldErrors(!!editor);
  useBackCloses(!!editor, editors.close);

  return (
    <Dialog
      // A new dialog for each block, which gets the focus again.
      key={editor?.key}
      open={!!editor}
      onClose={editors.close}
      title={t(editor?.base ? "formEdit" : "formNew")}
    >
      {editor && <BlockForm editor={editor} editors={editors} onOpenTask={onOpenTask} />}
    </Dialog>
  );
}

type FormProps = Omit<Props, "hidden"> & { editor: BlockEditor };

function BlockForm({ editor, editors, onOpenTask }: FormProps) {
  const t = useTranslations("Planning");
  const tasks = useTranslations("Tasks");
  const cancel = useTranslations("Projects");
  const locale = useLocale();
  const conflictId = useId();
  const form = useRef<HTMLFormElement>(null);
  const conflictBox = useRef<HTMLDivElement>(null);
  const plannedText = usePlannedText();
  const { draft, errors, saving, confirming, conflict, failure, gone, timeZone, base } = editor;

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  useEffect(() => {
    if (conflict) conflictBox.current?.focus();
  }, [conflict]);

  function set(values: Partial<BlockDraft>) {
    if (!saving) editors.put({ ...editor, draft: { ...draft, ...values }, errors: {} });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    // Saving on top of a change elsewhere takes the button that says so.
    if (saving || conflict) return;
    editors.save(editor);
  }

  const times = blockTimes(draft, timeZone, gone ? null : base);
  const settings = { locale, timeZone };
  const end = times && new Date(times.endsAt);
  const sameDay = end && today(end, timeZone) === today(new Date(times.startsAt), timeZone);
  const field = (name: keyof BlockDraft) => ({
    name,
    value: draft[name],
    error: errors[name],
    readOnly: saving,
  });

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {conflict && (
        <div
          ref={conflictBox}
          tabIndex={-1}
          role="group"
          aria-labelledby={conflictId}
          className="flex flex-col gap-3 rounded-control border border-danger-ink bg-surface p-3"
        >
          <div role="alert">
            <h3 id={conflictId} className="font-semibold">
              {t("conflict.title")}
            </h3>
            <p className="text-sm">{t(`conflict.${conflict.intent}`)}</p>
          </div>
          <p className="text-sm">
            {t("conflict.current", {
              when: plannedText(conflict.current, timeZone, new Date()),
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" aria-disabled={saving} onClick={() => editors.takeOver(editor)}>
              {t("conflict.takeOver")}
            </Button>
            <Button pending={saving} onClick={() => editors.run(editor, conflict.intent)}>
              {t(conflict.intent === "save" ? "conflict.overwrite" : "conflict.removeAnyway")}
            </Button>
          </div>
        </div>
      )}
      <p className="font-semibold break-words">{editor.task.title}</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          type="date"
          {...field("day")}
          max="9999-12-31"
          label={t("day")}
          onChange={(event) => set({ day: event.target.value })}
        />
        <TextField
          type="time"
          {...field("time")}
          label={t("start")}
          onChange={(event) => set({ time: event.target.value })}
        />
      </div>
      <div className="flex flex-col gap-2">
        <TextField
          type="number"
          inputMode="numeric"
          min={1}
          max={1440}
          {...field("minutes")}
          label={t("minutes")}
          onChange={(event) => set({ minutes: event.target.value })}
        />
        <div role="group" aria-label={t("quick")} className="flex flex-wrap gap-2">
          {quickMinutes.map((minutes) => (
            <Button
              key={minutes}
              variant={Number(draft.minutes) === minutes ? "primary" : "secondary"}
              aria-pressed={Number(draft.minutes) === minutes}
              aria-disabled={saving}
              onClick={() => set({ minutes: String(minutes) })}
            >
              {t("quickOption", { count: minutes })}
            </Button>
          ))}
        </div>
        <p role="status" className="text-sm text-muted">
          {end &&
            t("ends", {
              time: sameDay ? formatTime(end, settings) : formatDateTime(end, settings),
            })}
        </p>
      </div>
      {editor.offersTask && (
        <Button variant="quiet" className="self-start px-2!" onClick={() => onOpenTask(editor)}>
          {t("openTask")}
        </Button>
      )}

      {gone && (
        <p role="alert" className="rounded-control border border-danger-ink bg-surface p-3">
          {t("gone")}
        </p>
      )}
      {/* Here and not in a notification, which would cover the buttons on a phone. */}
      {failure && !saving && <FailureMessage failure={failure} signedOut={editor.signedOut} />}

      {confirming ? (
        <DiscardQuestion
          onKeep={() => editors.put({ ...editor, confirming: false })}
          onDiscard={() => editors.remove(editor)}
        />
      ) : (
        !conflict && (
          <div className="flex flex-wrap justify-between gap-2">
            {base && !gone ? (
              <Button
                variant="quiet"
                className="px-2! text-danger-ink!"
                aria-disabled={saving}
                onClick={() => editors.unplan(editor)}
              >
                {t("remove")}
              </Button>
            ) : (
              <span />
            )}
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={editors.close}>
                {cancel("cancel")}
              </Button>
              <Button type="submit" pending={saving}>
                {gone ? t("saveAsNew") : base ? tasks("save") : t("plan")}
              </Button>
            </div>
          </div>
        )
      )}
    </form>
  );
}
