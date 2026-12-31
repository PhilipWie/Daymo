/**
 * The five destinations, with their German names. `heading` is for a page whose
 * title is not its name.
 */
export const destinations: { path: string; name: string; heading?: RegExp }[] = [
  { path: "/", name: "Heute", heading: /^Heute: \p{L}+, \d{1,2}\. \p{L}+/u },
  { path: "/tasks", name: "Aufgaben" },
  { path: "/calendar", name: "Kalender", heading: /\d{1,2}\. \p{L}+/u },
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
