"use client";

// One event or due task, as a button that opens it or as a link.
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
  /** `chip` has one line, `row` shows the time too. */
  variant: "chip" | "row";
  className?: string;
};

const variants = {
  chip: "min-h-11 px-2 text-sm md:min-h-7",
  row: "min-h-13 px-3 py-2",
};

export function Entry({ item, onOpen, variant, className = "" }: Props) {
  const t = useTranslations("Calendar");
  const planning = useTranslations("Planning");
  const { press } = useDrag();
  // By whole days. Due tasks stay where they are.
  const onPointerDown =
    press && item.kind !== "task" && !item.event.pending
      ? (pointer: PointerEvent<HTMLElement>) => press({ type: "days", event: item.event }, pointer)
      : undefined;
  const row = variant === "row";
  const base = `select-none [-webkit-touch-callout:none] flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-chip text-left font-semibold hover:brightness-95 ${variants[variant]} ${className}`;
  const title = item.kind === "task" ? item.task.title : item.event.title;
  const text = (
    <span className="min-w-0 flex-1">
      <span className={row ? "block break-words" : "block truncate"}>{title}</span>
      {row ? (
        <span className="block text-sm font-normal">{item.time ?? t(item.kind === "task" ? "due" : "allDay")}</span>
      ) : (
        item.time && <span className="sr-only"> {item.time}</span>
      )}
    </span>
  );

  if (item.kind === "task") {
    const { projectId, projectColor, projectName } = item.task;
    return (
      <Link
        href={projectId ? projectPath(projectId) : inboxPath}
        className={`${base} ${softClasses[colorName(projectColor ?? "")]} ${item.task.pending ? "opacity-60" : ""}`}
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
        className={`${base} ${softClasses[colorName(block.projectColor ?? "")]} ${block.completed ? "line-through" : ""} aria-disabled:cursor-default aria-disabled:opacity-60`}
      >
        <CalendarRange aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="sr-only">{planning("plannedTask")}: </span>
        {text}
        {block.completed && <span className="sr-only">, {planning("done")}</span>}
        {block.projectName && <span className="sr-only">, {block.projectName}</span>}
      </button>
    );
  }
  const colors = item.kind === "bar" ? "bg-control text-text-strong" : "bg-accent-soft text-accent-soft-ink";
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
      className={`${base} ${colors} aria-disabled:cursor-default aria-disabled:opacity-60`}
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
