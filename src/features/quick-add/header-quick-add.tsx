"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

import { useOpenQuickAdd } from "./quick-add-button";

/** Quick add in the header of a page on phones. */
export function HeaderQuickAdd() {
  const t = useTranslations("QuickAdd");
  const open = useOpenQuickAdd();

  return (
    <Button
      aria-label={t("open")}
      onClick={open}
      className="size-12 shrink-0 rounded-card! px-0! md:hidden"
    >
      <Plus aria-hidden="true" className="size-5" />
    </Button>
  );
}
