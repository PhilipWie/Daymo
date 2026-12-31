// The input of the task search, shared by the service, the UI and MCP, and how
// the UI keeps it in the address.
import { z } from "zod";

import { dueDateSchema, itemIdSchema } from "./task-input";
import { taskPriorities, taskStatuses, type TaskPriority } from "./task-values";

export const searchLimits = {
  textLength: 200,
  words: 10,
  /** Projects or tags in one search. */
  ids: 50,
  pageSize: 100,
  /** Tasks in one recheck. */
  recheck: 200,
  /** Tasks that are left out, as they are on screen already. */
  exclude: 10_000,
  defaultPageSize: 50,
  offset: 1_000_000,
};

/** The list of tasks without a project, next to project IDs. */
export const inbox = "inbox";

export const searchStatuses = [...taskStatuses, "all"] as const;
export type SearchStatus = (typeof searchStatuses)[number];

/** `none` is a task without a due date. */
export const dueFilters = ["overdue", "today", "none"] as const;
export type DueFilter = (typeof dueFilters)[number];

export const searchSorts = ["due", "priority", "title", "created"] as const;
export type SearchSort = (typeof searchSorts)[number];

export const sortOrders = ["asc", "desc"] as const;
export type SortOrder = (typeof sortOrders)[number];

export const defaultOrder: Record<SearchSort, SortOrder> = {
  due: "asc",
  priority: "desc",
  title: "asc",
  created: "desc",
};

/** The words of a search text. NFC, so that a length means the same everywhere. */
const wordsOf = (text: string) => text.normalize("NFC").split(/\s+/).filter(Boolean);

const searchText = z
  .string()
  // PostgreSQL cannot store the null character.
  .refine((value) => !value.includes("\0"), "Invalid character")
  .max(searchLimits.textLength)
  .refine((value) => wordsOf(value).length <= searchLimits.words, "Too many words")
  .transform((value) => wordsOf(value).join(" "));

const sortedUnique = <T extends string>(values: T[]) => [...new Set(values)].sort();

const projectChoice = z.union([z.literal(inbox), itemIdSchema]);
const projectChoices = z.array(projectChoice).max(searchLimits.ids).transform(sortedUnique);
const tagChoices = z.array(itemIdSchema).max(searchLimits.ids).transform(sortedUnique);
const priorityChoices = z
  .array(z.enum(taskPriorities))
  .max(searchLimits.ids)
  .transform((values) => taskPriorities.filter((value) => values.includes(value)));

/**
 * All parts are optional and combine with "and". An empty list is no filter.
 * Within `projects` and `priorities` one value is enough, but a task needs all
 * of `tags` and all words of `text`.
 */
export const searchTasksSchema = z
  .strictObject({
    text: searchText.default(""),
    projects: projectChoices.default([]),
    tags: tagChoices.default([]),
    priorities: priorityChoices.default([]),
    status: z.enum(searchStatuses).default("open"),
    due: z.enum(dueFilters).optional(),
    dueFrom: dueDateSchema.optional(),
    dueTo: dueDateSchema.optional(),
    sort: z.enum(searchSorts).default("due"),
    /** Without it, the usual order of `sort`, see `defaultOrder`. */
    order: z.enum(sortOrders).optional(),
    limit: z.int().min(1).max(searchLimits.pageSize).default(searchLimits.defaultPageSize),
    offset: z.int().min(0).max(searchLimits.offset).default(0),
    /**
     * Matches to leave out. The page then continues with the others, whatever
     * has moved in the meantime: `offset` counts only those.
     */
    exclude: z.array(itemIdSchema).max(searchLimits.exclude).default([]),
  })
  .refine(({ dueFrom, dueTo }) => !dueFrom || !dueTo || dueFrom <= dueTo, {
    path: ["dueTo"],
    message: "Before dueFrom",
  })
  .transform((search) => ({ ...search, order: search.order ?? defaultOrder[search.sort] }));

export const recheckIdsSchema = z.array(itemIdSchema).max(searchLimits.recheck);

/** A search without the page. This is what the address holds. */
export type TaskSearch = Omit<
  z.output<typeof searchTasksSchema>,
  "limit" | "offset" | "exclude"
>;

export const emptySearch: TaskSearch = {
  text: "",
  projects: [],
  tags: [],
  priorities: [],
  status: "open",
  sort: "due",
  order: "asc",
};

/** `URLSearchParams`, or the `searchParams` of a Next.js page. */
export type SearchParams = URLSearchParams | Record<string, string | string[] | undefined>;

/** The values that `schema` accepts, each as the schema returns it. */
function accepted<S extends z.ZodType>(values: string[], schema: S): z.output<S>[] {
  return values.flatMap((value) => {
    const result = schema.safeParse(value);
    return result.success ? [result.data] : [];
  });
}

/** As many words as fit both limits, from the start. */
function usableText(value: string): string {
  let text = "";
  for (const word of wordsOf(value.replaceAll("\0", "")).slice(0, searchLimits.words)) {
    const longer = text ? `${text} ${word}` : word;
    // A single word that is too long is cut, but not between the halves of a character.
    if (longer.length > searchLimits.textLength) {
      return text || word.slice(0, searchLimits.textLength).replace(/[\uD800-\uDBFF]$/, "");
    }
    text = longer;
  }
  return text;
}

/** A date to search with. A year before 1000 is one still being typed, such as 0202. */
export const isUsableDate = (value: string) =>
  value >= "1000" && dueDateSchema.safeParse(value).success;

/**
 * The search in an address. Never fails: unknown keys and values are dropped. A
 * range that ends before it starts is kept, so that the user can correct it, see
 * `appliedSearch`.
 */
export function parseSearchParams(params: SearchParams): TaskSearch {
  const all = (key: string): string[] => {
    if (params instanceof URLSearchParams) return params.getAll(key);
    const value = Object.hasOwn(params, key) ? params[key] : undefined;
    return value === undefined ? [] : [value].flat();
  };
  const first = <S extends z.ZodType>(key: string, schema: S) => accepted(all(key), schema)[0];
  const many = <T extends string>(key: string, schema: z.ZodType<T>) =>
    sortedUnique(accepted(all(key), schema)).slice(0, searchLimits.ids);

  const sort = first("sort", z.enum(searchSorts)) ?? "due";
  const due = first("due", z.enum(dueFilters));
  const dueFrom = first("from", dueDateSchema);
  const dueTo = first("to", dueDateSchema);

  return {
    text: usableText(all("q")[0] ?? ""),
    projects: many("project", projectChoice),
    tags: many("tag", itemIdSchema),
    priorities: priorityChoices.parse(accepted(all("priority"), z.enum(taskPriorities))),
    status: first("status", z.enum(searchStatuses)) ?? "open",
    ...(due && { due }),
    ...(dueFrom && { dueFrom }),
    ...(dueTo && { dueTo }),
    sort,
    order: first("order", z.enum(sortOrders)) ?? defaultOrder[sort],
  };
}

function rawParams(search: Partial<TaskSearch>): URLSearchParams {
  const params = new URLSearchParams();
  const add = (key: string, ...values: (string | TaskPriority | undefined)[]) => {
    for (const value of values) if (value) params.append(key, value);
  };
  add("q", search.text);
  add("project", ...(search.projects ?? []));
  add("tag", ...(search.tags ?? []));
  add("priority", ...(search.priorities ?? []));
  add("status", search.status);
  add("due", search.due);
  add("from", search.dueFrom);
  add("to", search.dueTo);
  add("sort", search.sort);
  add("order", search.order);
  return params;
}

/**
 * The address of a search, always in the same order and without the defaults, so
 * that `emptySearch` gives an empty one. Invalid values are left out.
 */
export function toSearchParams(search: Partial<TaskSearch>): URLSearchParams {
  const valid = parseSearchParams(rawParams(search));
  return rawParams({
    ...valid,
    status: valid.status === "open" ? undefined : valid.status,
    sort: valid.sort === "due" ? undefined : valid.sort,
    order: valid.order === defaultOrder[valid.sort] ? undefined : valid.order,
  });
}

/** Whether the date range ends before it starts. */
export const isReversed = ({ dueFrom, dueTo }: Pick<TaskSearch, "dueFrom" | "dueTo">) =>
  !!dueFrom && !!dueTo && dueTo < dueFrom;

/** What to search for: of a reversed range, neither end. */
export function appliedSearch(search: TaskSearch): TaskSearch {
  if (!isReversed(search)) return search;
  const rest = { ...search };
  delete rest.dueFrom;
  delete rest.dueTo;
  return rest;
}

/**
 * The search without projects and tags that no longer exist, for an old address.
 * The service rejects unknown IDs.
 */
export function withKnownIds(
  search: TaskSearch,
  known: { projectIds: Iterable<string>; tagIds: Iterable<string> },
): TaskSearch {
  const projects = new Set([inbox, ...known.projectIds]);
  const tags = new Set(known.tagIds);
  return {
    ...search,
    projects: search.projects.filter((id) => projects.has(id)),
    tags: search.tags.filter((id) => tags.has(id)),
  };
}
