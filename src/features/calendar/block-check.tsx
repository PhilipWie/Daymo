"use client";

// The check box of a time block, which completes and reopens its task.
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import { checkClasses } from "@/components/ui/color-dot";
import type { BlockView } from "@/features/planning/types";
import { useTasks } from "@/features/tasks/tasks-provider";
import type { TaskView } from "@/features/tasks/types";
import { colorName } from "@/lib/project-colors";

/** As the tasks take it. Of what is not here, completing needs nothing. */
const taskOf = (block: BlockView): TaskView => ({
  id: block.taskId,
  title: block.title,
  status: block.completed ? "completed" : "open",
  version: block.taskVersion,
  projectId: block.projectId,
  parentId: block.parentId,
  recurrenceRule: block.recurrenceRule,
  priority: block.priority,
  notes: "",
  dueDate: null,
  dueTime: null,
  recurrenceStart: null,
  tags: [],
  subtasks: [],
  position: 0,
  createdAt: "",
});

type Props = {
  block: BlockView;
  /** 44 px wide on a phone. Without it 24, for a narrow column. */
  wide?: boolean;
  className?: string;
};

export function BlockCheck({ block, wide = true, className = "" }: Props) {
  const t = useTranslations("Planning");
  const { toggle } = useTasks();
  const done = block.completed;
  const [border, filled] = checkClasses[colorName(block.projectColor ?? "")];

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={t("check", { title: block.title })}
      aria-disabled={block.pending || undefined}
      onClick={() => {
        if (!block.pending) toggle(taskOf(block));
      }}
      // At least 24 px, and 44 on a phone as far as the block has the room.
      className={`flex min-h-6 w-6 shrink-0 cursor-pointer justify-center rounded-chip aria-disabled:cursor-default aria-disabled:opacity-60 ${wide ? "max-md:w-11" : ""} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex size-5 items-center justify-center rounded-chip border-2 ${border} ${done ? `${filled} text-on-solid` : "bg-surface"}`}
      >
        {done && <Check className="size-3.5" />}
      </span>
    </button>
  );
}
