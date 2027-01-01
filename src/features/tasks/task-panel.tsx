"use client";

// The chosen task beside a list, where there is room for two columns. The form
// is rendered here by the provider, which holds its input.
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";

import { TaskForm, type TaskFormProps } from "./task-form";
import { useTasks } from "./tasks-provider";

const wideQuery = "(min-width: 64rem)";

function subscribe(listener: () => void) {
  const media = window.matchMedia?.(wideQuery);
  media?.addEventListener("change", listener);
  return () => media?.removeEventListener("change", listener);
}
const isWide = () => !!window.matchMedia?.(wideQuery).matches;

/** A list with the panel beside it. */
export function WithPanel({ children }: { children: ReactNode }) {
  return (
    <div
      data-wide
      className="max-lg:mx-auto max-lg:max-w-3xl lg:grid lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] lg:items-start lg:gap-8"
    >
      <div className="min-w-0">{children}</div>
      <TaskPanel />
    </div>
  );
}

/** The place for the chosen task, which only wide windows have. */
function TaskPanel() {
  const t = useTranslations("Tasks");
  const wide = useSyncExternalStore(subscribe, isWide, () => false);
  const { chosen, offerPanel, leavePanel } = useTasks();
  // On leaving the page and on narrowing the window.
  const leave = useEffectEvent(() => leavePanel());
  useEffect(() => {
    if (wide) return () => leave();
  }, [wide]);
  if (!wide) return null;

  return (
    <section
      ref={offerPanel}
      data-task-panel
      aria-label={chosen?.title || t("panel.name")}
      // Ends above a message, which would cover the button to save.
      className="sticky top-9 max-h-[calc(100dvh-4.5rem-var(--message-space))] scroll-pb-24 overflow-y-auto overscroll-contain rounded-panel bg-control-soft px-5 pt-5"
    >
      {!chosen && <p className="pb-5 text-muted">{t("panel.empty")}</p>}
    </section>
  );
}

type PanelTaskProps = Omit<TaskFormProps, "titleField" | "panel"> & {
  /** Counts the requests to move the focus here. */
  asked: number;
};

/** What the panel shows for its task. */
export function PanelTask({ asked, ...form }: PanelTaskProps) {
  const t = useTranslations("Tasks");
  const common = useTranslations("Common");
  const heading = useRef<HTMLHeadingElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const { editor, onClose } = form;
  const { base } = editor;

  useEffect(() => {
    const section = heading.current?.closest("section");
    if (section) section.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [asked]);

  return (
    <div
      className="flex flex-col gap-4"
      onKeyDown={(event) => {
        // A list or menu inside takes its own Escape.
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) {
          return;
        }
        event.preventDefault();
        onClose();
      }}
    >
      <div className="flex items-center justify-between gap-4">
        <h2
          ref={heading}
          tabIndex={-1}
          className="min-w-0 rounded-control font-display text-xl font-semibold"
        >
          {t(base ? (base.parentId ? "editSubtask" : "editTask") : "newTask")}
        </h2>
        <Button
          variant="quiet"
          aria-label={common("close")}
          onClick={onClose}
          className="w-11 px-0!"
        >
          <X aria-hidden="true" className="size-5" />
        </Button>
      </div>
      <TaskForm {...form} panel titleField={titleField} />
    </div>
  );
}
