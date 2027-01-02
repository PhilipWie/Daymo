"use client";

// One event, block or due task on one line: its check box, and a button that
// opens it.
import { Repeat } from "lucide-react";
import { useTranslations } from "next-intl";
import type { PointerEvent } from "react";

import { softClasses } from "@/components/ui/color-dot";
import { colorName } from "@/lib/project-colors";

import type { AgendaItem } from "./agenda";
import { dueEvent } from "./blocks";
import { EntryCheck } from "./entry-check";
import { eventKey, type EventView } from "./types";
import { useDrag } from "./use-drag";

export type OpenEvent = (event: EventView) => void;

/** A task without a time as the event that the others are. */
export const eventOf = (item: AgendaItem): EventView =>
  // A whole day has no zone.
  item.kind === "task" ? dueEvent(item.task, "UTC") : item.event;

/** The colour of its project, and for an event by how long it is. */
export function entryColors(event: EventView, bar = false): string {
  const task = event.block ?? event.due;
  if (task) return softClasses[colorName(task.projectColor ?? "")];
  return bar ? "bg-control text-text-strong" : "bg-accent-soft text-accent-soft-ink";
}

/** The title of an entry with what is said beside it. */
export function EntryTitle({ event }: { event: EventView }) {
  const t = useTranslations("Calendar");
  const planning = useTranslations("Planning");
  const repeats = !!event.occurrenceDate || !!event.due?.repeats;
  return (
    <>
      {repeats && (
        <>
          <Repeat aria-hidden="true" className="mr-1 inline size-3 align-[-1px]" />
          <span className="sr-only">{t("repeats")}: </span>
        </>
      )}
      {event.block && <span className="sr-only">{planning("plannedTask")}: </span>}
      {event.due && <span className="sr-only">{t("task")}: </span>}
      {event.title}
      {event.completed && <span className="sr-only">, {planning("done")}</span>}
    </>
  );
}

type Props = {
  item: AgendaItem;
  onOpen: OpenEvent;
  /** In a column that has no room for a check box on a phone. */
  narrow?: boolean;
  className?: string;
};

export function Entry({ item, onOpen, narrow = false, className = "" }: Props) {
  const { press } = useDrag();
  const event = eventOf(item);
  const project = (event.block ?? event.due)?.projectName;
  // By whole days.
  const onPointerDown =
    press && !event.pending
      ? (pointer: PointerEvent<HTMLElement>) => press({ type: "days", event }, pointer)
      : undefined;

  return (
    <div
      data-drag-box
      className={`flex w-full min-w-0 rounded-chip ${entryColors(event, item.kind === "bar")} ${event.pending ? "opacity-60" : ""}`}
    >
      <EntryCheck
        event={event}
        wide={!narrow}
        className={`items-center *:mt-0 ${narrow ? "max-md:hidden" : ""}`}
      />
      <button
        type="button"
        data-event={eventKey(event)}
        data-event-id={event.id}
        // Not until the server has it, as with tasks.
        aria-disabled={event.pending || undefined}
        onPointerDown={onPointerDown}
        onClick={() => {
          if (!event.pending) onOpen(event);
        }}
        className={`select-none [-webkit-touch-callout:none] flex min-h-11 min-w-0 flex-1 cursor-pointer items-center rounded-chip pr-2 pl-1 text-left text-sm font-semibold hover:brightness-95 aria-disabled:cursor-default md:min-h-7 ${narrow ? "max-md:pl-2" : ""} ${className}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block truncate ${event.completed ? "text-muted line-through" : ""}`}>
            <EntryTitle event={event} />
          </span>
          {item.time && <span className="sr-only"> {item.time}</span>}
        </span>
        {project && <span className="sr-only">, {project}</span>}
      </button>
    </div>
  );
}

export const itemKey = (item: AgendaItem) => (item.kind === "task" ? item.task.id : eventKey(item.event));
