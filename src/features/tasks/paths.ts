export const tasksPath = "/tasks";
export const inboxPath = "/tasks/inbox";
export const projectPath = (id: string) => `/tasks/projects/${id}` as const;
export const tagsPath = "/tasks/tags";
export const trashPath = "/trash";
