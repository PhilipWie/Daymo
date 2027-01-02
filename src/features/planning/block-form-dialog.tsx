"use client";

// Plans a task, and moves or removes a time block. The input and what happens to
// it are in `use-block-editor.ts`.
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type FormEvent } from "react";

import { useHoldErrors } from "@/components/changes/changes-provider";
import { LengthInputs } from "@/components/length-inputs";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DiscardQuestion } from "@/components/ui/discard-question";
import { FailureMessage } from "@/components/ui/failure-message";
import { TextField } from "@/components/ui/text-field";
import { FocusButton } from "@/features/focus/task-focus";
import { useBackCloses } from "@/lib/changes/use-back-closes";

import { blockTimes, type BlockDraft } from "./draft";
import { usePlannedText } from "./planned-time";
import { isUnsaved, type BlockEditor, type useBlockEditor } from "./use-block-editor";

type Editors = ReturnType<typeof useBlockEditor>;

type Props = {
  editors: Editors;
  /** While the input waits, for example behind another dialog. */
  hidden: boolean;
  /** The form whose task is being loaded. */
  opening?: number;
  onOpenTask: (editor: BlockEditor) => void;
};

export function BlockFormDialog({ editors, hidden, opening, onOpenTask }: Props) {
  const t = useTranslations("Planning");
  const editor = hidden ? undefined : editors.editor;
  useHoldErrors(!!editor);
  useBackCloses(!!editor, editors.close);
  // The unplanned tasks beside the one that is planned, noted before it goes.
  const beside = useRef<{ key: number; ids: string[] }>(undefined);

  function noteBeside({ key, task }: BlockEditor) {
    const ids = [...document.querySelectorAll<HTMLElement>("[data-unplanned]")].map(
      (button) => button.dataset.unplanned!,
    );
    const at = ids.indexOf(task.id);
    if (at < 0) return;
    beside.current = { key, ids: [...ids.slice(at + 1), ...ids.slice(0, at).reverse()] };
  }

  /**
   * After planning or moving: to the block. Else to what opened the form, else to
   * the next unplanned task or the heading of that section.
   */
  function returnFocus(opener: Element | null) {
    const done = editors.done();
    if (!editor || done?.key !== editor.key) return [];
    const all = (selector: string) => [...document.querySelectorAll(selector)];
    const blocks = done.intent === "save" ? all(`[data-event-id="${done.blockId}"]`) : [];
    const same = blocks.find((element) => element === opener) ?? null;
    const next = beside.current?.key === editor.key ? beside.current.ids : [];
    return [
      same,
      ...blocks,
      opener,
      ...next.flatMap((id) => all(`[data-unplanned="${id}"]`)),
      ...all("[data-unplanned-heading]"),
    ];
  }

  return (
    <Dialog
      // A new dialog for each block, which gets the focus again.
      key={editor?.key}
      open={!!editor}
      onClose={editors.close}
      onDismiss={editor && (() => editors.remove(editor))}
      title={t(editor?.base ? "formEdit" : "formNew")}
      returnFocus={returnFocus}
    >
      {editor && (
        <BlockForm
          editor={editor}
          editors={editors}
          opening={opening === editor.key}
          onOpenTask={onOpenTask}
          onSave={noteBeside}
        />
      )}
    </Dialog>
  );
}

type FormProps = Pick<Props, "editors" | "onOpenTask"> & {
  editor: BlockEditor;
  opening: boolean;
  onSave: (editor: BlockEditor) => void;
};

function BlockForm({ editor, editors, opening, onOpenTask, onSave }: FormProps) {
  const t = useTranslations("Planning");
  const tasks = useTranslations("Tasks");
  const cancel = useTranslations("Projects");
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

  /** Closes the dialog on the way to the timer, unless input would be lost. */
  function leave() {
    if (editor.confirming) return false;
    const clean = saving || !isUnsaved(editor);
    editors.close();
    return clean;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    // Saving on top of a change elsewhere takes the button that says so.
    if (saving || conflict) return;
    onSave(editor);
    editors.save(editor);
  }

  const times = blockTimes(draft, timeZone, gone ? null : base);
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
      {base && !gone && !base.completed && (
        <div className="self-start">
          <FocusButton task={editor.task} leave={leave} labelled />
        </div>
      )}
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
      <LengthInputs
        value={draft.minutes}
        error={errors.minutes}
        readOnly={saving}
        times={times}
        timeZone={timeZone}
        onChange={(minutes) => set({ minutes })}
      />
      {editor.toggle && base && !gone && (
        <Button
          variant="secondary"
          className="self-start"
          aria-disabled={saving}
          onClick={() => {
            if (saving) return;
            editor.toggle!();
            // Input stays, and the form with it.
            if (!isUnsaved(editor)) editors.close();
            else editors.put({ ...editor, toggle: undefined });
          }}
        >
          {tasks(base.completed ? "reopenEntry" : "completeEntry")}
        </Button>
      )}
      {editor.offersTask && (
        <Button
          variant="quiet"
          className="self-start px-2!"
          pending={opening}
          onClick={() => onOpenTask(editor)}
        >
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
