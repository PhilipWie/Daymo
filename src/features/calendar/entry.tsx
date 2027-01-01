"use client";

// One event or due task, as a button that opens it or as a link, on one line.
import { CalendarRange, ListTodo, Repeat } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { PointerEvent } from "react";

import { softClasses } from "@/components/ui/color-dot";
import { inboxPath, projectPath } from "@/features/tasks/paths";
import { colorName } from "@/lib/project-colors";

import type { AgendaItem } from "./agenda";
import { eventKey, type EventView } from "./types";
import { useDrag } from "./use-drag";

export type OpenEvent = (event: EventView) => void;

type Props = {
  item: AgendaItem;
  onOpen: OpenEvent;
  className?: string;
};

/** The colour of its project, and without one by what it is. */
export function entryColors(item: AgendaItem): string {
  if (item.kind === "task") return softClasses[colorName(item.task.projectColor ?? "")];
  const { block } = item.event;
  if (block) return softClasses[colorName(block.projectColor ?? "")];
  return item.kind === "bar" ? "bg-control text-text-strong" : "bg-accent-soft text-accent-soft-ink";
}

export function Entry({ item, onOpen, className = "" }: Props) {
  const t = useTranslations("Calendar");
  const planning = useTranslations("Planning");
  const { press } = useDrag();
  // By whole days. Due tasks stay where they are.
  const onPointerDown =
    press && item.kind !== "task" && !item.event.pending
      ? (pointer: PointerEvent<HTMLElement>) => press({ type: "days", event: item.event }, pointer)
      : undefined;
  const base = `select-none [-webkit-touch-callout:none] flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-chip text-left font-semibold hover:brightness-95 min-h-11 px-2 text-sm md:min-h-7 ${className}`;
  const title = item.kind === "task" ? item.task.title : item.event.title;
  const text = (
    <span className="min-w-0 flex-1">
      <span className="block truncate">{title}</span>
      {item.time && <span className="sr-only"> {item.time}</span>}
    </span>
  );

  if (item.kind === "task") {
    const { projectId, projectName } = item.task;
    return (
      <Link
        href={projectId ? projectPath(projectId) : inboxPath}
        className={`${base} ${entryColors(item)} ${item.task.pending ? "opacity-60" : ""}`}
      >
        <ListTodo aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="sr-only">{t("task")}: </span>
        {text}
        {projectName && <span className="sr-only">, {projectName}</span>}
      </Link>
    );
  }
  const { block } = item.event;
  if (block) {
    return (
      <button
        type="button"
        data-event={eventKey(item.event)}
        data-event-id={item.event.id}
        aria-disabled={item.event.pending || undefined}
        onPointerDown={onPointerDown}
        onClick={() => {
          if (!item.event.pending) onOpen(item.event);
        }}
        className={`${base} ${entryColors(item)} ${block.completed ? "line-through" : ""} aria-disabled:cursor-default aria-disabled:opacity-60`}
      >
        <CalendarRange aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="sr-only">{planning("plannedTask")}: </span>
        {text}
        {block.completed && <span className="sr-only">, {planning("done")}</span>}
        {block.projectName && <span className="sr-only">, {block.projectName}</span>}
      </button>
    );
  }
  return (
    <button
      type="button"
      data-event={eventKey(item.event)}
      data-event-id={item.event.id}
      // Not until the server has it, as with tasks.
      aria-disabled={item.event.pending || undefined}
      onPointerDown={onPointerDown}
      onClick={() => {
        if (!item.event.pending) onOpen(item.event);
      }}
      className={`${base} ${entryColors(item)} aria-disabled:cursor-default aria-disabled:opacity-60`}
    >
      {item.event.occurrenceDate && (
        <>
          <Repeat aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="sr-only">{t("repeats")}: </span>
        </>
      )}
      {text}
    </button>
  );
}

export const itemKey = (item: AgendaItem) => (item.kind === "task" ? item.task.id : eventKey(item.event));
