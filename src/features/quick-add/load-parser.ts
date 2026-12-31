// The parser is only loaded for quick add, so that no page pays for it.
import type { parseQuickAdd, remainingRemovals } from "@/lib/quick-add";

export type Parser = {
  parse: typeof parseQuickAdd;
  remaining: typeof remainingRemovals;
};

let loading: Promise<Parser> | undefined;

export function loadParser(): Promise<Parser> {
  loading ??= import("@/lib/quick-add").then(
    (module) => ({ parse: module.parseQuickAdd, remaining: module.remainingRemovals }),
    (error: unknown) => {
      // The next attempt tries again, for example after the network is back.
      loading = undefined;
      throw error;
    },
  );
  return loading;
}
