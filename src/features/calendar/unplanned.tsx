"use client";

// The open tasks without a block in the future, each a button that plans it.
import { useId, useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { ColorDot } from "@/components/ui/color-dot";

import type { CalendarSnapshot } from "./types";
import { useDrag } from "./use-drag";

/** As many as are shown before the user asks for all. */
const COLLAPSED = 8;

type Task = NonNullable<CalendarSnapshot["unplanned"]>["tasks"][number];
type Props = {
  tasks: Task[];
  total: number;
  onPlan: (task: Task) => void;
  /** Of the list beside the grid, which has a button for it. */
  onClose?: () => void;
  /** In a dialog, which has the title. Nothing can be dragged out of it. */
  sheet?: boolean;
  /** Beside the month, which has no times to drag a task to. */
  fixed?: boolean;
};

export function Unplanned({ tasks, total, onPlan, onClose, sheet, fixed = sheet }: Props) {
  const t = useTranslations("Planning");
  const id = useId();
  const [all, setAll] = useState(false);
  const drag = useDrag();
  const press = fixed ? undefined : drag.press;
  const shown = all ? tasks : tasks.slice(0, COLLAPSED);

  return (
    <section aria-labelledby={sheet ? undefined : id}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        {/* Gets the focus after planning, if nothing closer is there. */}
        {!sheet && (
          <div className="flex w-full items-start justify-between gap-2">
            <h2
              id={id}
              tabIndex={-1}
              data-unplanned-heading
              className="min-w-0 self-center font-display text-xl font-semibold break-words hyphens-auto"
            >
              {t("unplanned.title")}
            </h2>
            <Button variant="quiet" aria-label={t("unplanned.close")} onClick={onClose} className="w-11 shrink-0 px-0!">
              <X aria-hidden="true" className="size-5" />
            </Button>
          </div>
        )}
        {total > 0 && <span className="text-muted">{t("unplanned.total", { count: total })}</span>}
      </div>
      {total > 0 && !fixed && <p className="mb-2 text-sm text-muted">{t("unplanned.dragHint")}</p>}
      {total === 0 ? (
        <p className="text-muted">{t("unplanned.empty")}</p>
      ) : (
        <ul className={sheet ? "flex flex-wrap gap-2" : "flex flex-col gap-2"}>
          {shown.map((task) => (
            <li key={task.id} className="max-w-full">
              <button
                type="button"
                data-unplanned={sheet ? undefined : task.id}
                aria-label={t("unplanned.plan", { title: task.title })}
                onPointerDown={press && ((event) => press({ type: "plan", task }, event))}
                onClick={() => onPlan(task)}
                className={`select-none [-webkit-touch-callout:none] inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2.5 rounded-control border border-border bg-surface px-3 text-left font-medium shadow-card hover:bg-surface-hover ${sheet ? "" : "w-full py-1"}`}
              >
                <ColorDot color={task.projectColor ?? ""} />
                <span className="min-w-0 break-words">{task.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {tasks.length > COLLAPSED && (
        <Button variant="quiet" className="mt-2 px-2!" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t("unplanned.showLess") : t("unplanned.showAll", { count: tasks.length })}
        </Button>
      )}
      {all && total > tasks.length && (
        <p className="text-sm text-muted">{t("unplanned.rest", { count: total - tasks.length })}</p>
      )}
    </section>
  );
}
