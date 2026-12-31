// Which lists an answer of the server has to bring, and loading them again after
// a change with an unknown outcome. See `tasks-provider.tsx`.
import { useState } from "react";

import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { useReload } from "@/lib/changes/use-reload";

import { loadSnapshot } from "./api";
import { all, inbox, maxLists, type ListKey, type Snapshot } from "./types";

export function useShownLists(
  /** Whether the list of all tasks has been loaded, and so has to stay current. */
  hasAll: () => boolean,
  receive: (snapshot: Snapshot) => void,
) {
  // Not state: only requests read it.
  const [onScreen] = useState(() => {
    let list: ListKey = inbox;
    return { get: () => list, set: (next: ListKey) => void (list = next) };
  });
  // Lists of changes with an unknown outcome.
  const [unsure] = useState(() => new Set<ListKey>());

  /** The lists to ask for: the one on screen, all tasks, and these. */
  const listsFor = (affected: ListKey[] = []) =>
    [...new Set([onScreen.get(), ...(hasAll() ? [all] : []), ...affected])].slice(0, maxLists);

  const load = useReload(async () => {
    const lists = listsFor([...unsure]);
    const loaded = await loadSnapshot(lists, SEND_TIMEOUT);
    if ("status" in loaded) return loaded.status === "signed_out";
    for (const list of lists) unsure.delete(list);
    receive(loaded);
    return true;
  });

  return {
    show: onScreen.set,
    listsFor,
    /** Loads the shown lists, and these, until the server answers. */
    reload(affected: ListKey[] = []) {
      for (const list of affected) unsure.add(list);
      return load();
    },
  };
}
