"use client";

import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent } from "react";

import { useTasks } from "@/features/tasks/tasks-provider";

import { visibleInlineField } from "./inline-field";
import { loadParser } from "./load-parser";
import { isShortcut, useShortcut } from "./shortcut";

/** Opens quick add, on the page of a project with that project. */
export function useOpenQuickAdd() {
  const { openQuickAdd } = useTasks();
  const pathname = usePathname();
  return () => {
    // Today and the tasks page have a field of their own, the latter not on phones.
    const inline = visibleInlineField();
    if (inline) return inline.focus();
    openQuickAdd(/^\/tasks\/projects\/([^/]+)/.exec(pathname)?.[1] ?? null);
  };
}

/** The key for quick add, on every page. It shows nothing. */
export function QuickAddKey() {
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

  return null;
}
