// Which entry of the navigation belongs to an address. Exactly one does.

const inbox = "/tasks/inbox";
/** Reached from the settings, which have the only entry for them. */
const inSettings = ["/trash", "/history"];
const project = /^\/tasks\/projects\/[^/]+/;

/** The entry in the menu of the lists: search and the tags belong to the tasks. */
export function activeEntry(pathname: string): string {
  if (pathname === "/") return "/";
  if (pathname === inbox) return inbox;
  const open = project.exec(pathname)?.[0];
  if (open) return open;
  if (inSettings.includes(pathname)) return "/settings";
  return `/${pathname.split("/")[1]}`;
}

/** The entry of the bar and the tab bar, which have no lists of their own. */
export function activeTab(pathname: string): string {
  return pathname.startsWith("/tasks/") ? "/tasks" : activeEntry(pathname);
}

/** For `aria-current`: "page" is the page itself, "true" the section of a page below it. */
export function currentOf(href: string, pathname: string, entry = activeEntry) {
  if (entry(pathname) !== href) return undefined;
  return pathname === href ? "page" : "true";
}
