"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { Button } from "@/components/ui/button";

import type { Draft } from "./draft";

type NewSubtasksProps = {
  draft: Draft;
  error?: string;
  readOnly: boolean;
  onChange: (values: Partial<Draft>) => void;
};

/** The subtasks of a task that is not saved yet. They are created with it. */
export function NewSubtasks({ draft, error, readOnly, onChange }: NewSubtasksProps) {
  const t = useTranslations("Tasks");
  const id = useId();
  const { subtasks, subtaskText } = draft;

  function add() {
    const title = subtaskText.trim();
    if (!title || readOnly) return;
    onChange({ subtasks: [...subtasks, { id: crypto.randomUUID(), title }], subtaskText: "" });
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {t("subtasks")}
      </label>
      {subtasks.length > 0 && (
        <ul aria-label={t("subtasks")}>
          {subtasks.map((subtask) => (
            <li key={subtask.id} className="flex items-center gap-2 border-b border-border">
              <span className="min-w-0 flex-1 break-words">{subtask.title}</span>
              <Button
                variant="quiet"
                aria-label={t("removeSubtask", { title: subtask.title })}
                aria-disabled={readOnly}
                onClick={() => {
                  onChange({ subtasks: subtasks.filter((other) => other !== subtask) });
                  document.querySelector<HTMLElement>(`[id="${id}"]`)?.focus();
                }}
                className="px-0!"
              >
                <X aria-hidden="true" className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          id={id}
          name="subtasks"
          placeholder={t("newSubtask")}
          autoComplete="off"
          enterKeyHint="enter"
          value={subtaskText}
          readOnly={readOnly}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChange({ subtaskText: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            // Adds the subtask and does not save the task.
            event.preventDefault();
            add();
          }}
          className="min-h-11 min-w-0 flex-1 rounded-control border border-input bg-surface px-3 aria-invalid:border-danger-ink"
        />
        <Button
          variant="secondary"
          aria-label={t("addSubtask")}
          aria-disabled={readOnly}
          onClick={() => {
            add();
            document.querySelector<HTMLElement>(`[id="${id}"]`)?.focus();
          }}
        >
          {t("addShort")}
        </Button>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}
