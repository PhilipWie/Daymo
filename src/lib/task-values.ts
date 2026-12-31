// The fixed values of tasks, projects, tags, events and their history. The database
// constraints in `schema.ts` are built from these lists, so keep this file free
// of dependencies.

/** In ascending order, which is also how the database sorts them. */
export const taskPriorities = ["none", "low", "medium", "high"] as const;
export type TaskPriority = (typeof taskPriorities)[number];

export const taskStatuses = ["open", "completed"] as const;
export type TaskStatus = (typeof taskStatuses)[number];

export const calendarProviders = ["local"] as const;

export const auditedEntities = [
  "task",
  "project",
  "tag",
  "event",
  "time_block",
  "focus_session",
] as const;
export type AuditedEntity = (typeof auditedEntities)[number];

export const auditActions = [
  "create",
  "update",
  "complete",
  "reopen",
  "move",
  "trash",
  "restore",
  "archive",
  "unarchive",
  "delete",
] as const;
export type AuditAction = (typeof auditActions)[number];
