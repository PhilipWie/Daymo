"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";

import { Dialog } from "@/components/ui/dialog";

import { TaskForm, type TaskFormProps } from "./task-form";
import type { Editor } from "./use-task-editors";

type TaskDialogProps = Omit<TaskFormProps, "editor" | "titleField" | "panel"> & {
  editor: Editor | undefined;
};

export function TaskDialog({ editor, onClose, ...actions }: TaskDialogProps) {
  const t = useTranslations("Tasks");
  const titleField = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      // A new dialog for each task, which gets the focus again.
      key={editor?.key}
      open={!!editor}
      onClose={onClose}
      onDismiss={editor && (() => actions.onDiscard(editor))}
      title={
        editor?.base
          ? t(editor.base.parentId ? "editSubtask" : "editTask")
          : t("newTask")
      }
      initialFocus={editor && !editor.base ? titleField : undefined}
    >
      {editor && (
        <TaskForm editor={editor} titleField={titleField} onClose={onClose} {...actions} />
      )}
    </Dialog>
  );
}
