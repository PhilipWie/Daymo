"use client";

import { Plus } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent } from "react";

import { Button } from "@/components/ui/button";
import { useTasks } from "@/features/tasks/tasks-provider";

import { inlineFieldSelector } from "./inline-quick-add";
import { loadParser } from "./load-parser";
import { isShortcut, shortcutKey, useShortcut } from "./shortcut";

/** The button on every page with the navigation, and its key. */
export function QuickAddButton() {
  const t = useTranslations("QuickAdd");
  const { openQuickAdd } = useTasks();
  const pathname = usePathname();
  const shortcut = useShortcut();
  function open() {
    // The tasks page has its own field, which phones do not show.
    const inline = document.querySelector<HTMLInputElement>(inlineFieldSelector);
    if (inline?.checkVisibility?.()) return inline.focus();
    openQuickAdd(/^\/tasks\/projects\/([^/]+)/.exec(pathname)?.[1] ?? null);
  }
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
      className="size-15 rounded-panel! px-0! shadow-raised md:size-auto md:w-full md:justify-start md:rounded-control! md:px-3! md:shadow-none"
    >
      <Plus aria-hidden="true" className="size-6 shrink-0 md:size-5" />
      {/* The name of the button, also where only the plus is seen. */}
      <span className="sr-only md:not-sr-only">{t("open")}</span>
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
