// All tools. A new area gets a file of its own and a line here.
import { calendarTools } from "./calendar";
import { dayTools } from "./day";
import { focusTools } from "./focus";
import { projectTools } from "./projects";
import { taskTools } from "./tasks";
import type { Tool } from "./tool";

export const tools: readonly Tool[] = [
  ...projectTools,
  ...taskTools,
  ...calendarTools,
  ...dayTools,
  ...focusTools,
];
