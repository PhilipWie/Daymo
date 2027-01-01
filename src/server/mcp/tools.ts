// All tools. A new area gets a file of its own and a line here.
import { calendarTools } from "./calendar";
import { dayTools } from "./day";
import { eventTools } from "./events";
import { focusTools } from "./focus";
import { planTools } from "./planning";
import { projectTools } from "./projects";
import { taskTools } from "./tasks";
import type { Tool } from "./tool";
import { trashTools } from "./trash";

export const tools: readonly Tool[] = [
  ...projectTools,
  ...taskTools,
  ...trashTools,
  ...calendarTools,
  ...eventTools,
  ...planTools,
  ...dayTools,
  ...focusTools,
];
