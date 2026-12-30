"use client";

import { Check, CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/text-field";
import { colorName, projectColors } from "@/lib/project-colors";
import { maxLength } from "@/lib/task-input";

import { ColorDot } from "./color-dot";
import type { Meta } from "./types";
import type { NameEditor, Values } from "./use-name-editor";

type NameDialogProps = {
  editor: NameEditor | undefined;
  meta: Meta;
  onClose: () => void;
  onChange: (editor: NameEditor) => void;
  onSubmit: (editor: NameEditor) => void;
  onRemove: (editor: NameEditor) => void;
  onDiscard: (editor: NameEditor) => void;
  onSaveAsNew: (editor: NameEditor) => void;
};

/** Creates, edits and removes a project or a tag. */
export function NameDialog({ editor, onClose, ...actions }: NameDialogProps) {
  const t = useTranslations("Projects");
  const nameField = useRef<HTMLInputElement>(null);
  const tag = editor?.kind === "tag";

  return (
    <Dialog
      key={editor?.key}
      open={!!editor}
      onClose={onClose}
      title={
        tag
          ? t(editor.base ? "editTag" : "newTag")
          : t(editor?.base ? "editProject" : "newProject")
      }
      initialFocus={editor && !editor.base ? nameField : undefined}
    >
      {editor && <NameForm editor={editor} nameField={nameField} {...actions} />}
    </Dialog>
  );
}

type NameFormProps = Omit<NameDialogProps, "editor" | "onClose"> & {
  editor: NameEditor;
  nameField: React.RefObject<HTMLInputElement | null>;
};

function NameForm(props: NameFormProps) {
  const { editor, meta, nameField, onChange, onSubmit, onRemove, onDiscard, onSaveAsNew } = props;
  const t = useTranslations("Projects");
  const tasks = useTranslations("Tasks");
  const id = useId();
  const keepButton = useRef<HTMLButtonElement>(null);
  const { kind, base, values, saving, confirming, gone, conflict } = editor;
  const project = kind === "project";

  useEffect(() => {
    if (confirming) keepButton.current?.focus();
  }, [confirming]);

  function set(next: Partial<Values>) {
    if (!saving) onChange({ ...editor, values: { ...values, ...next }, error: undefined });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (gone) return onSaveAsNew(editor);
    // Saving on top of a change elsewhere: the button says so.
    onSubmit(editor);
  }

  // The numbers as the server has them now.
  const item = base && (project ? meta.projects : meta.tags).find((other) => other.id === base.id);
  const count = (item ?? base)?.taskCount ?? 0;

  function keep() {
    onChange({ ...editor, confirming: undefined });
    nameField.current?.focus();
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {conflict && (
        <p role="alert" className="rounded-md border border-danger bg-surface p-3 break-words">
          {t("conflict", { name: conflict.name })}
          {"color" in conflict && ` ${t("conflictColor", { color: t(`color.${colorName(conflict.color)}`) })}`}
        </p>
      )}
      <TextField
        ref={nameField}
        name="name"
        label={t("name")}
        value={values.name}
        error={
          editor.error &&
          t(`error.${editor.error}`, {
            max: project ? maxLength.projectName : maxLength.tagName,
          })
        }
        readOnly={saving}
        autoComplete="off"
        onChange={(event) => set({ name: event.target.value })}
      />
      {project && (
        <fieldset>
          <legend className="mb-1 font-medium">{t("colorLabel")}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {projectColors.map((color) => {
              const checked = colorName(values.color) === color.name;
              return (
                <label
                  key={color.name}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-2 has-checked:border-accent has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-focus-ring"
                >
                  <input
                    type="radio"
                    name="color"
                    value={color.value}
                    checked={checked}
                    onChange={() => set({ color: color.value })}
                    className="sr-only"
                  />
                  <ColorDot color={color.value} className="size-4" />
                  <span className="min-w-0 flex-1 text-sm">{t(`color.${color.name}`)}</span>
                  {checked && <Check aria-hidden="true" className="size-4 shrink-0" />}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {gone && (
        <p role="alert" className="rounded-md border border-danger bg-surface p-3">
          {t(project ? "gone" : "tagGone")}
        </p>
      )}
      {editor.failure && !saving && (
        <p role="alert" className="flex gap-2 rounded-md border border-danger bg-surface p-3">
          <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
          <span className="min-w-0 break-words">
            {editor.failure}
            {editor.signedOut && (
              <>
                {" "}
                <a href="/login" target="_blank" rel="noopener" className="font-semibold underline">
                  {tasks("loginAgain")}
                </a>
              </>
            )}
          </span>
        </p>
      )}

      {confirming ? (
        <div role="group" aria-labelledby={`${id}-question`} className="flex flex-col gap-2">
          <p id={`${id}-question`} role="alert" className="font-semibold break-words">
            {confirming === "discard"
              ? tasks("discardQuestion")
              : t(project ? "trashQuestion" : "deleteQuestion", {
                  name: base!.name,
                  count,
                })}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button ref={keepButton} variant="secondary" onClick={keep}>
              {confirming === "discard" ? tasks("keepEditing") : t("cancel")}
            </Button>
            <Button
              variant="danger"
              onClick={() => (confirming === "discard" ? onDiscard(editor) : onRemove(editor))}
            >
              {confirming === "discard"
                ? tasks("discard")
                : t(project ? "trash" : "delete")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap justify-between gap-2">
          {base && !gone ? (
            <Button
              variant="quiet"
              className="px-2! text-danger!"
              aria-disabled={saving}
              onClick={() => onChange({ ...editor, confirming: "remove" })}
            >
              {t(project ? "trash" : "delete")}
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" pending={saving}>
            {gone ? t("saveAsNew") : conflict ? tasks("conflict.overwrite") : tasks("save")}
          </Button>
        </div>
      )}
      {base && !gone && (
        <p className="text-sm text-muted">
          {t("usedBy", { count })}
        </p>
      )}
    </form>
  );
}
