// Quick add as a dialog and at the top of the tasks page, each with its own text.
import type { Draft } from "@/features/tasks/draft";
import type { Core } from "@/features/tasks/core";
import type { Meta } from "@/features/tasks/types";

import { useQuickAdd } from "./use-quick-add";
import type { QuickAddActions } from "./use-quick-add-form";
import type { Quiet } from "@/features/tasks/use-task-editors";

type Editors = {
  create: (draft: Draft, quiet: Quiet) => string;
  openNew: (projectId: string | null, input: Draft) => void;
  showFailed: () => void;
  failures: number;
};

export function useQuickAdds(
  core: Core,
  load: Parameters<typeof useQuickAdd>[1],
  meta: Meta | undefined,
  editors: Editors,
) {
  const dialog = useQuickAdd(core, load);
  const inline = useQuickAdd(core, load);

  const actions = (quick: typeof dialog): QuickAddActions => ({
    meta,
    failures: editors.failures,
    onClose: quick.close,
    onDiscard: quick.discard,
    onKeep: quick.keep,
    onType: quick.type,
    onRemove: quick.remove,
    onSubmit: (draft) => quick.submit(draft, editors.create),
    onDetails: (draft) => {
      quick.discard();
      editors.openNew(draft.projectId || null, draft);
    },
    onRetry: quick.refresh,
    onShowFailure: editors.showFailed,
  });

  return {
    dialog,
    dialogActions: actions(dialog),
    inline: { quickAdd: inline.quickAdd, open: () => inline.open(null), ...actions(inline) },
    unsaved: dialog.unsaved || inline.unsaved,
  };
}
