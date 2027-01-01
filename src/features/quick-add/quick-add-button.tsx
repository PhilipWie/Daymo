"use client";

import { Plus } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent } from "react";

import { Button } from "@/components/ui/button";
import { useTasks } from "@/features/tasks/tasks-provider";

import { visibleInlineField } from "./inline-field";
import { loadParser } from "./load-parser";
import { isShortcut, shortcutKey, useShortcut } from "./shortcut";

/** Opens quick add, on the page of a project with that project. */
export function useOpenQuickAdd() {
  const { openQuickAdd } = useTasks();
  const pathname = usePathname();
  return () => {
    // The tasks page has its own field, which phones do not show.
    const inline = visibleInlineField();
    if (inline) return inline.focus();
    openQuickAdd(/^\/tasks\/projects\/([^/]+)/.exec(pathname)?.[1] ?? null);
  };
}

/** The button in the sidebar, and the key for quick add. Also mounted on phones. */
export function QuickAddButton() {
  const t = useTranslations("QuickAdd");
  const shortcut = useShortcut();
  const open = useOpenQuickAdd();
  const openByKey = useEffectEvent((event: KeyboardEvent) => {
    if (!isShortcut(event)) return;
    // Else the key lands in the field that gets the focus.
    event.preventDefault();
    open();
  });

  // Fetched early, so that it is there when the dialog opens.
  useEffect(() => {
    const timer = setTimeout(() => void loadParser().catch(() => {}), 1_000);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!shortcut) return;
    const listener = (event: KeyboardEvent) => openByKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [shortcut]);

  return (
    <Button
      onClick={open}
      aria-keyshortcuts={shortcut ? shortcutKey : undefined}
      title={shortcut ? t("openWithKey", { key: shortcutKey.toUpperCase() }) : undefined}
      className="w-full justify-start! px-3!"
    >
      <Plus aria-hidden="true" className="size-5 shrink-0" />
      <span>{t("open")}</span>
      {shortcut && (
        <kbd
          aria-hidden="true"
          className="ml-auto hidden rounded-chip border border-on-accent px-2 font-sans text-sm md:inline"
        >
          {shortcutKey.toUpperCase()}
        </kbd>
      )}
    </Button>
  );
}
