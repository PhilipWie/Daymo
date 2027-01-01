"use client";

// The open tasks without a block in the future, each a button that plans it.
import { useId, useState } from "react";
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
  /** In a dialog, which has the title. Nothing can be dragged out of it. */
  sheet?: boolean;
};

export function Unplanned({ tasks, total, onPlan, sheet }: Props) {
  const t = useTranslations("Planning");
  const id = useId();
  const [all, setAll] = useState(false);
  const drag = useDrag();
  const press = sheet ? undefined : drag.press;
  const shown = all ? tasks : tasks.slice(0, COLLAPSED);

  return (
    <section aria-labelledby={sheet ? undefined : id} className={sheet ? "" : "mt-5 max-md:hidden"}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        {/* Gets the focus after planning, if nothing closer is there. */}
        {!sheet && (
          <h2 id={id} tabIndex={-1} data-unplanned-heading className="font-display text-xl font-semibold">
            {t("unplanned.title")}
          </h2>
        )}
        {total > 0 && <span className="text-muted">{t("unplanned.total", { count: total })}</span>}
      </div>
      {total > 0 && !sheet && <p className="mb-2 text-sm text-muted">{t("unplanned.dragHint")}</p>}
      {total === 0 ? (
        <p className="text-muted">{t("unplanned.empty")}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {shown.map((task) => (
            <li key={task.id} className="max-w-full">
              <button
                type="button"
                data-unplanned={sheet ? undefined : task.id}
                aria-label={t("unplanned.plan", { title: task.title })}
                onPointerDown={press && ((event) => press({ type: "plan", task }, event))}
                onClick={() => onPlan(task)}
                className={`select-none [-webkit-touch-callout:none] inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2.5 rounded-control bg-surface px-3 text-left font-medium shadow-card hover:bg-surface-hover ${sheet ? "border border-border" : ""}`}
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
