// The parser is only loaded for quick add, so that no page pays for it.
import type { parseQuickAdd } from "@/lib/quick-add";

export type Parser = typeof parseQuickAdd;

let loading: Promise<Parser> | undefined;

export function loadParser(): Promise<Parser> {
  loading ??= import("@/lib/quick-add").then(
    (module) => module.parseQuickAdd,
    (error: unknown) => {
      // The next attempt tries again, for example after the network is back.
      loading = undefined;
      throw error;
    },
  );
  return loading;
}
