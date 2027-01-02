"use client";

// The check box of an entry: of an event or occurrence, a time block or a due
// task. It stands beside the button that opens the entry, never inside it.
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import { checkClasses } from "@/components/ui/color-dot";
import { colorName } from "@/lib/project-colors";

import { useToggleEntry } from "./entry-actions";
import type { EventView } from "./types";

type Props = {
  event: EventView;
  /** 44 px wide on a phone and for a finger. Without it 24, for a narrow column. */
  wide?: boolean;
  className?: string;
};

export function EntryCheck({ event, wide = true, className = "" }: Props) {
  const t = useTranslations("Planning");
  const toggle = useToggleEntry();
  const done = event.completed;
  const color = (event.block ?? event.due)?.projectColor;
  const [border, filled] = checkClasses[colorName(color ?? "")];

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={t("check", { title: event.title })}
      aria-disabled={event.pending || undefined}
      onClick={() => {
        if (!event.pending) toggle(event);
      }}
      // At least 24 px, and 44 for a finger as far as the entry has the room.
      className={`flex min-h-6 w-6 shrink-0 cursor-pointer justify-center rounded-chip aria-disabled:cursor-default aria-disabled:opacity-60 ${wide ? "max-md:w-11 pointer-coarse:w-11" : ""} ${className}`}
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
