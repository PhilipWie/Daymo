// What the rows of a list of tasks need: which subtasks are open, and where the
// focus goes when a task leaves its place.
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { focusFirst, titleButton } from "@/components/focus-beside";
import { formatNumber } from "@/lib/format";

import { useTasks } from "./tasks-provider";
import type { State, TaskView } from "./types";
import type { Tomorrow } from "./use-task-editors";

type Options = {
  /** The tasks of each section, in the order of the screen. */
  shown: Record<"open" | "completed", TaskView[]>;
  state: State;
  now: Date;
  timeZone: string;
  /** Of the Today view: how to move the task with this ID to tomorrow. */
  tomorrow?: (id: string) => ReturnType<Tomorrow>;
};

/** Which element gets the focus once another one has left the page. */
type FocusMove = { gone: string; then: string[]; afterDialog: boolean };

const row = (section: "open" | "completed", id: string) =>
  `[data-section="${section}"] [data-task="${id}"]`;

/** What every list keeps: its button to add, or the chosen filter. */
const lastResort = "[data-add], [data-home]";

/** Above this number, the subtasks of a task start collapsed. */
const SHOWN_SUBTASKS = 5;

export function useTaskRows({ shown, state, now, timeZone, tomorrow }: Options) {
  const { toggle, openTask, reorder, subtasks } = useTasks();
  const { announce } = useChanges();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const container = useRef<HTMLDivElement>(null);
  const focusMove = useRef<FocusMove>(null);
  const focusAdd = useRef<string>(null);

  useEffect(() => {
    const add = focusAdd.current;
    if (add) {
      focusAdd.current = null;
      container.current?.querySelector<HTMLElement>(`[data-add-subtask="${add}"]`)?.focus();
    }
    const move = focusMove.current;
    const root = container.current;
    if (!move || !root || root.querySelector(move.gone)) return;
    if (move.afterDialog && document.querySelector("dialog[open]")) return;
    focusMove.current = null;
    // Not if the user has moved on meanwhile.
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused.tagName !== "MAIN") return;
    for (const selector of move.then) {
      if (focusFirst(root, selector)) return;
    }
    // A filter can stand outside of the list, and phones hide the button to add.
    if (!focusFirst(document, lastResort)) focusFirst(document, titleButton);
  });

  /** Where the focus goes when a task leaves its place. */
  function moveFocus(task: TaskView, control: string, otherwise: string, afterDialog = false) {
    const section = task.status;
    const tasks = shown[section];
    const index = tasks.findIndex((other) => other.id === task.id);
    const neighbour = tasks[index + 1] ?? tasks[index - 1];
    // Also when it only moves to another group of its section.
    const group = container.current
      ?.querySelector(row(section, task.id))
      ?.closest("[data-group]")
      ?.getAttribute("data-group");
    focusMove.current = {
      gone: group ? `[data-group="${group}"] [data-task="${task.id}"]` : row(section, task.id),
      then: [
        `${row(section, task.id)} ${control}`,
        ...(neighbour ? [`${row(section, neighbour.id)} ${control}`] : []),
        otherwise,
        lastResort,
      ],
      afterDialog,
    };
  }

  function toggleRow(task: TaskView) {
    if (document.activeElement?.closest(`[data-task="${task.id}"]`)) {
      moveFocus(
        task,
        '[role="checkbox"]',
        task.status === "open" ? "summary" : `${row("open", task.id)} [role="checkbox"]`,
      );
    }
    toggle(task);
  }

  /** Reopening a subtask takes its completed task back to the open ones. */
  function toggleSubtask(task: TaskView, subtask: TaskView) {
    if (task.status === "completed" && subtask.status === "completed") {
      focusMove.current = {
        gone: row("completed", task.id),
        then: [
          `${row("open", task.id)} [data-subtask="${subtask.id}"] [role="checkbox"]`,
          lastResort,
        ],
        afterDialog: false,
      };
      // It stays open over there.
      setExpanded((all) => ({ ...all, [task.id]: true }));
    }
    toggle(subtask);
  }

  function openRow(task: TaskView) {
    // In case it goes to the trash in the dialog.
    moveFocus(task, "[data-title]", lastResort, true);
    const open = task.status === "open" && !task.pending;
    openTask(task, tomorrow && open ? () => tomorrow(task.id) : undefined);
  }

  /** Before the button `control` of a row takes its task away. */
  function leave(task: TaskView, control: string) {
    if (document.activeElement?.closest(`[data-task="${task.id}"]`)) {
      moveFocus(task, control, lastResort);
    }
  }

  return {
    container,
    leave,
    /** Forgets where the focus was to go. */
    stay: () => {
      focusMove.current = null;
    },
    /** What could not be added is not hidden. */
    expanded: (task: TaskView) =>
      !!subtasks.adds[task.id]?.failed.length ||
      (expanded[task.id] ??
        ((task.subtasks.length > 0 && task.subtasks.length <= SHOWN_SUBTASKS) ||
          !!subtasks.adds[task.id]?.text)),
    /** What every row of the list gets. */
    props: {
      now,
      timeZone,
      tags: state.meta.tags,
      announce,
      onExpand: (task: TaskView, value: boolean, focus?: boolean) => {
        setExpanded((all) => (all[task.id] === value ? all : { ...all, [task.id]: value }));
        if (focus) focusAdd.current = task.id;
      },
      onMove: reorder,
      onToggle: toggleRow,
      onToggleSubtask: toggleSubtask,
      onOpen: openRow,
    },
  };
}

/** The newest completed tasks, collapsed. */
export function CompletedSection({
  total,
  shown,
  children,
}: {
  total: number;
  shown: number;
  children: ReactNode;
}) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  // Stays as the user left it, also when the section is empty for a moment.
  const [open, setOpen] = useState(false);
  if (total === 0) return null;

  return (
    <details className="mt-6" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer rounded-control px-2 py-2.5 font-semibold">
        {t("completed", { count: formatNumber(total, { locale }) })}
      </summary>
      {children}
      {total > shown && (
        <p className="px-2 py-3 text-sm text-muted">
          {t("completedLimit", { count: formatNumber(shown, { locale }) })}
        </p>
      )}
    </details>
  );
}
