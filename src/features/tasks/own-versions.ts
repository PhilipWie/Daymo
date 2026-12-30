/**
 * The versions that this page made itself. An edit expects the version that the
 * user saw. If the page's own earlier changes came after it, the edit expects
 * the last of those, so that it does not conflict with them. A change from
 * elsewhere breaks the chain.
 */
export function ownVersions() {
  const next = new Map<string, number>();
  return {
    /** After a change of this page, which counted an item from one version to another. */
    record(id: string, from: number, to: number) {
      if (to > from) next.set(`${id} ${from}`, to);
    },
    latest(id: string, seen: number): number {
      let version = seen;
      while (next.has(`${id} ${version}`)) version = next.get(`${id} ${version}`)!;
      return version;
    },
  };
}
