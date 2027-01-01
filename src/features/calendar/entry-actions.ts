// What a press on an entry of the calendar or of Today does: its check box
// completes it, the rest opens it.
import { usePlanning } from "@/features/planning/planning-provider";
import { useTasks } from "@/features/tasks/tasks-provider";

import { taskOfBlock, taskOfDue } from "./blocks";
import { useCalendarContext } from "./calendar-provider";
import type { EventView } from "./types";

export function useToggleEntry() {
  const tasks = useTasks();
  const { events } = useCalendarContext();
  return (event: EventView) => {
    if (event.block) return tasks.toggle(taskOfBlock(event.block));
    if (event.due) return tasks.toggle(taskOfDue(event.due));
    events.toggle(event);
  };
}

/** Opens the form of an event, of a block or of a due task, where the user is. */
export function useOpenEntry(timeZone: string, series: Record<string, EventView>) {
  const tasks = useTasks();
  const planning = usePlanning();
  const { events } = useCalendarContext();
  const toggle = useToggleEntry();
  return (event: EventView) => {
    const { block, due } = event;
    if (due) return void tasks.openById(due.id, due.title);
    if (block) return planning.openBlock(block, timeZone, true, () => toggle(event));
    events.openEvent(event, series[event.id]);
  };
}
