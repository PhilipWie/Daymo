// The tools about projects and tags.
import { z } from "zod";

import { listProjectsWithCounts } from "../services/projects";
import { listTags } from "../services/tags";
import { readTimeZone } from "../services/user-settings";

import { pageInfo, pageInput, pageOutput, paginate } from "./pages";
import { unwrap } from "./results";
import { defineTool } from "./tool";

const listProjects = defineTool({
  name: "list_projects",
  scope: "read",
  title: "List projects and tags",
  description: [
    "Lists the projects of the user, also archived ones, in the order of the app, and all tags.",
    "Use it to learn the IDs that search_tasks takes, or to see where open tasks are.",
    "A task is in one project or in none, which is the Inbox. The Inbox is not listed here.",
    "`openCount` counts the open tasks of a project without their subtasks.",
    "Projects come in pages. All tags are in the first one, with offset 0, and only there.",
  ].join(" "),
  input: z.strictObject(pageInput(100, 200)),
  output: z.object({
    projects: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        color: z.string(),
        archived: z.boolean(),
        openCount: z.int(),
        version: z.int().describe("Counts the changes of the project, for move_to_trash."),
      }),
    ),
    tags: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
    ...pageOutput,
    timeZone: z.string().describe("The time zone of the user."),
  }),
  async run(author, page) {
    const projects = unwrap(await listProjectsWithCounts(author)).value;
    const tags = page.offset === 0 ? unwrap(await listTags(author)).value : undefined;
    const { items, total, nextOffset } = paginate(projects, page);
    return {
      projects: items.map(({ archivedAt, ...project }) => ({
        ...project,
        archived: !!archivedAt,
      })),
      ...(tags && { tags }),
      ...pageInfo(total, nextOffset),
      timeZone: await readTimeZone(author),
    };
  },
});

export const projectTools = [listProjects];
