import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import { colorName } from "@/lib/project-colors";

import { checkClasses } from "@/components/ui/color-dot";
import type { TaskView } from "./types";

type CheckButtonProps = {
  task: TaskView;
  onToggle: (task: TaskView) => void;
  /** The colour of the project. Without one, as for the Inbox, it is grey. */
  color?: string;
  /** The name of the project, where nothing else says it. */
  project?: string;
};

/** Completes and reopens a task or subtask. */
export function CheckButton({ task, onToggle, color = "", project }: CheckButtonProps) {
  const t = useTranslations("Tasks");
  const done = task.status === "completed";
  const [border, filled] = checkClasses[colorName(color)];

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={
        project ? t("doneIn", { title: task.title, project }) : t("done", { title: task.title })
      }
      aria-disabled={task.pending || undefined}
      onClick={() => {
        if (!task.pending) onToggle(task);
      }}
      className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-control hover:bg-surface-hover aria-disabled:cursor-default aria-disabled:opacity-60"
    >
      <span
        aria-hidden="true"
        className={`flex size-6 items-center justify-center rounded-chip border-2 ${border} ${done ? `${filled} text-on-solid` : ""}`}
      >
        {done && <Check className="size-4" />}
      </span>
    </button>
  );
}
