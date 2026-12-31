import { Circle, CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import type { TaskView } from "./types";

/** Completes and reopens a task or subtask. */
export function CheckButton({ task, onToggle }: { task: TaskView; onToggle: (task: TaskView) => void }) {
  const t = useTranslations("Tasks");
  const done = task.status === "completed";

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={t("done", { title: task.title })}
      aria-disabled={task.pending || undefined}
      onClick={() => {
        if (!task.pending) onToggle(task);
      }}
      className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-control hover:bg-surface-hover aria-disabled:cursor-default aria-disabled:opacity-60"
    >
      {done ? (
        <CircleCheck aria-hidden="true" className="size-6 text-accent-ink" />
      ) : (
        <Circle aria-hidden="true" className="size-6 text-muted" />
      )}
    </button>
  );
}
