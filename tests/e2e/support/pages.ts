/** The five destinations, with their German names. */
export const destinations = [
  { path: "/", name: "Heute" },
  { path: "/tasks", name: "Aufgaben" },
  { path: "/calendar", name: "Kalender" },
  { path: "/focus", name: "Fokus" },
  { path: "/settings", name: "Einstellungen" },
];

/** Every page that can be visited, including the one for unknown addresses. */
export const paths = [
  ...destinations.map(({ path }) => path),
  "/tasks/inbox",
  "/trash",
  "/history",
  "/tasks/search",
  "/does-not-exist",
];
