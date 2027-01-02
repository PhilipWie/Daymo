// What quick add holds. It lives in `TasksProvider`, so that typed text survives
// navigation and the login, and waits in the same order as the other dialogs.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import type { Core } from "@/features/tasks/core";
import type { Draft } from "@/features/tasks/draft";
import { inboxPath, projectPath } from "@/features/tasks/paths";
import type { Quiet } from "@/features/tasks/use-task-editors";
import type { QuickAddRemoval } from "@/lib/quick-add";
import type { Failure } from "@/lib/request";

import type { Parser } from "./load-parser";
import type { Typed } from "./preview";

export type Sent = {
  /** The ID of the task. */
  id: string;
  title: string;
  projectId: string;
  /** Without it, the answer is not there yet. */
  created?: boolean;
};

export type QuickAdd = Typed & {
  key: number;
  /** Of all waiting dialogs, the lowest is shown. */
  rank: number;
  /** The project that was open, for a task whose text names none. */
  openProject: string | null;
  /** Asking whether to discard the text. */
  confirming: boolean;
  /** The last task that was sent from here. */
  sent?: Sent;
  /** Why the projects, tags and time zone could not be loaded. */
  unavailable?: Failure["status"];
};

type Create = (draft: Draft, quiet: Quiet) => string;

export const listPath = (projectId: string) => (projectId ? projectPath(projectId) : inboxPath);

export function useQuickAdd(
  core: Core,
  load: () => Promise<Failure | undefined>,
  /** For the field of a page, which can be left while its text stays. */
  onScreen: () => boolean = () => true,
) {
  const t = useTranslations("QuickAdd");
  const [quickAdd, setQuickAdd] = useState<QuickAdd>();
  // For answers that arrive later.
  const latest = useRef(quickAdd);
  useEffect(() => {
    latest.current = quickAdd;
  }, [quickAdd]);

  const change = (values: (old: QuickAdd) => Partial<QuickAdd>) =>
    setQuickAdd((old) => old && { ...old, ...values(old) });

  /** Loads what the preview needs, also again after a failure. */
  function refresh() {
    change(() => ({ unavailable: undefined }));
    void load().then((failure) => change(() => ({ unavailable: failure?.status })));
  }

  function open(openProject: string | null) {
    const key = core.nextKey();
    setQuickAdd({
      key,
      rank: -key,
      text: "",
      removed: [],
      at: Date.now(),
      openProject,
      confirming: false,
    });
    refresh();
  }

  function type(text: string, remaining?: Parser["remaining"]) {
    change((old) => ({
      text,
      at: Date.now(),
      // A removal ends with its words, and an empty field has none.
      removed: !text.trim() ? [] : (remaining?.(text, old.removed) ?? old.removed),
      confirming: false,
    }));
  }

  const remove = (removals: QuickAddRemoval[]) =>
    change((old) => ({ removed: [...old.removed, ...removals] }));

  /** Sends the task and empties the field for the next one. */
  function submit(draft: Draft, create: Create) {
    const title = draft.title.trim();
    const { projectId } = draft;
    const id: string = create(draft, {
      saved: () => {
        const open = latest.current;
        if (!open || !onScreen()) {
          // Else it says "being saved" when the field is seen again.
          change((old) => (old.sent?.id === id ? { sent: undefined } : {}));
          return core.inform(t("created", { title }), {
            href: listPath(projectId),
            text: t("showList"),
            here: true,
          });
        }
        core.announce(t("created", { title }));
        change((old) => (old.sent?.id === id ? { sent: { ...old.sent, created: true } } : {}));
      },
      // The waiting dialog says the rest, so it is not "being saved" anymore.
      failed: () => change((old) => (old.sent?.id === id ? { sent: undefined } : {})),
    });
    change(() => ({
      text: "",
      removed: [],
      confirming: false,
      sent: { id, title, projectId },
    }));
  }

  const discard = () => setQuickAdd(undefined);

  /** Closes, unless that would lose text. Then it asks. */
  function close() {
    if (!quickAdd) return;
    if (!quickAdd.text.trim()) return discard();
    // Never discards: a second Escape goes back to the field.
    change((old) => ({ confirming: !old.confirming }));
  }

  return {
    quickAdd,
    unsaved: !!quickAdd?.text.trim(),
    open,
    type,
    remove,
    submit,
    refresh,
    close,
    discard,
    /** Forgets the line about the last task. */
    leave: () => change(() => ({ sent: undefined })),
    keep: () => change(() => ({ confirming: false })),
  };
}
