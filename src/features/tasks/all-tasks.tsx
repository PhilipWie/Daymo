"use client";

// The tasks of all projects, grouped by when they are due.
import { ListTodo } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";

import { PageHeader } from "@/components/page-header";
import { ListsTitle } from "@/components/shell/lists-title";
import { cardClass } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { InlineQuickAdd } from "@/features/quick-add/inline-quick-add";
import { searchPath } from "@/features/search/types";
import { isKnownTimeZone, today } from "@/lib/due-date";
import { formatNumber } from "@/lib/format";
import { colorName } from "@/lib/project-colors";

import { inkClasses } from "@/components/ui/color-dot";
import { groupTasks, taskFilters, toFilter, type TaskFilter } from "./groups";
import { OrphanSubtasks } from "./orphan-subtasks";
import { tasksPath } from "./paths";
import { PhoneTasks } from "./phone-tasks";
import { SearchLink } from "./search-link";
import { listOf } from "./state";
import { TaskRow } from "./task-row";
import { useTaskState } from "./tasks-provider";
import { all, type Snapshot, type TaskView } from "./types";
import { useNow } from "@/lib/use-now";
import { CompletedSection, useTaskRows } from "./use-task-rows";

type AllTasksProps = {
  /** As the server rendered the page. */
  snapshot: Snapshot;
  timeZone: string;
  /** The server's time, for the first render. */
  now: number;
};

/** A filter is an entry of the history, so that back returns to the one before. */
function showFilter(filter: TaskFilter) {
  const url = filter === "all" ? tasksPath : `${tasksPath}?show=${filter}`;
  window.history.pushState(null, "", url);
}

export function AllTasksView({ snapshot, timeZone, now: serverNow }: AllTasksProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const state = useTaskState(snapshot, all);
  const filter = toFilter(useSearchParams().get("show"));
  const now = useNow(serverNow);
  const lists = listOf(state, all);
  const projects = new Map(state.meta.projects.map((project) => [project.id, project]));
  // Also at once when a project is archived or goes to the trash.
  const listed = (task: TaskView) => {
    if (task.projectId === null) return true;
    const project = projects.get(task.projectId);
    return !!project && !project.archived;
  };
  const open = lists.open.filter(listed);
  const completed = lists.completed.filter(listed);
  const groups = groupTasks(open, today(now, timeZone));
  const shown = filter === "all" ? groups : groups.filter(({ group }) => group === filter);
  const { container, expanded, props } = useTaskRows({
    shown: { open: shown.flatMap(({ tasks }) => tasks), completed },
    state,
    now,
    timeZone,
  });

  const row = (task: TaskView) => {
    const project = task.projectId ? projects.get(task.projectId) : undefined;
    return (
      <TaskRow
        key={task.id}
        {...props}
        task={task}
        color={project?.color}
        expanded={expanded(task)}
        context={
          <span
            className={`min-w-0 font-semibold break-words ${inkClasses[colorName(project?.color ?? "")]}`}
          >
            {project?.name ?? t("inbox")}
          </span>
        }
      />
    );
  };

  // The same on both sizes, each with its own IDs.
  const heading = (id: string, { group, tasks }: (typeof groups)[number]) => (
    <div className="mb-2 flex items-baseline gap-2.5 px-1">
      <h2 id={id} className="font-display text-xl font-semibold">
        {t(`filter.${group}`)}
      </h2>
      <span className="text-muted">
        {t(lists.more && group === groups.at(-1)!.group ? "openAtLeast" : "openCount", {
          count: formatNumber(tasks.length, { locale }),
        })}
      </span>
    </div>
  );
  const limit = lists.more && (
    <p className="text-sm text-muted">
      {t("openLimit", { count: formatNumber(lists.open.length, { locale }) })}{" "}
      <Link href={searchPath} className="font-semibold underline">
        {t("openLimitSearch")}
      </Link>
    </p>
  );

  return (
    <>
      <PageHeader
        actions={
          <>
            <SearchLink href={searchPath} className="max-md:hidden" />
            <HeaderQuickAdd />
          </>
        }
      >
        <ListsTitle name={t("title")} />
      </PageHeader>
      <div className="flex flex-col gap-5">
        <InlineQuickAdd />

        <div role="group" aria-label={t("filter.label")} className="flex flex-wrap gap-1.5">
          {taskFilters.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === filter}
              // Where the focus goes when the last task has gone.
              data-home={value === filter || undefined}
              onClick={() => {
                if (value !== filter) showFilter(value);
              }}
              className="min-h-11 cursor-pointer rounded-control bg-control px-4 font-semibold text-text-strong hover:brightness-95 aria-pressed:bg-selected aria-pressed:text-on-selected"
            >
              {t(`filter.${value}`)}
            </button>
          ))}
        </div>

        {!isKnownTimeZone(timeZone) && <p>{t("unknownZone", { zone: timeZone })}</p>}

        <OrphanSubtasks list={all} state={state} />

        {open.length === 0 && lists.completedTotal === 0 ? (
          <EmptyState icon={ListTodo} title={t("emptyTitle")} description={t("emptyAll")} />
        ) : (
          // With tasks left out, the group may only seem to be empty.
          shown.length === 0 &&
          !lists.more && (
            <p className="py-4 text-muted">{t(open.length ? "nothingHere" : "allDone")}</p>
          )
        )}

        <PhoneTasks
          groups={shown}
          completed={completed}
          completedTotal={lists.completedTotal}
          state={state}
          now={now}
          timeZone={timeZone}
          heading={heading}
          limit={limit}
        />

        <div ref={container} data-desktop className="max-md:hidden md:contents">
          {shown.map((section) => (
            <section key={section.group} aria-labelledby={`group-${section.group}`}>
              {heading(`group-${section.group}`, section)}
              <ul
                data-section="open"
                data-group={section.group}
                aria-labelledby={`group-${section.group}`}
                className={cardClass}
              >
                {section.tasks.map(row)}
              </ul>
            </section>
          ))}

          {limit}

          <CompletedSection total={lists.completedTotal} shown={completed.length}>
            <ul data-section="completed" aria-label={t("completedList")} className={cardClass}>
              {completed.map(row)}
            </ul>
          </CompletedSection>
        </div>
      </div>
    </>
  );
}
