"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

import { useOpenQuickAdd } from "./quick-add-key";
import { shortcutKey, useShortcut } from "./shortcut";

/** Quick add in the header of a page. */
export function HeaderQuickAdd({ className = "" }: { className?: string }) {
  const t = useTranslations("QuickAdd");
  const shortcut = useShortcut();
  const open = useOpenQuickAdd();

  return (
    <Button
      aria-label={t("open")}
      aria-keyshortcuts={shortcut ? shortcutKey : undefined}
      title={shortcut ? t("openWithKey", { key: shortcutKey.toUpperCase() }) : undefined}
      onClick={open}
      className={`size-12 shrink-0 rounded-card! px-0! ${className}`}
    >
      <Plus aria-hidden="true" className="size-5" />
    </Button>
  );
}
