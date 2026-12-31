"use client";

import { ChevronDown, ChevronUp, List } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useId, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { historyPath } from "@/features/history/paths";
import { searchPath } from "@/features/search/types";

import { ListsNav, projectPath, tagsPath, trashPath } from "./lists-nav";
import { useTaskState } from "./tasks-provider";
import type { Snapshot } from "./types";

/**
 * Around every task view: the lists beside it on a wide screen, and behind one
 * button on a narrow one, so that they take no room there until asked for.
 */
export function ListsFrame({ snapshot, children }: { snapshot: Snapshot; children: ReactNode }) {
  const t = useTranslations("Projects");
  const searchTitle = useTranslations("Search")("title");
  const { meta } = useTaskState(snapshot);
  const pathname = usePathname();
  const panel = useId();
  // Closes by itself on another page.
  const [openOn, setOpenOn] = useState<string>();
  const open = openOn === pathname;
  const project = meta.projects.find((other) => pathname === projectPath(other.id));
  const current =
    pathname === searchPath
      ? searchTitle
      : pathname === tagsPath
        ? t("tags")
        : pathname === trashPath
          ? t("trashList")
          : pathname === historyPath
            ? t("historyList")
            : (project?.name ?? t("inbox"));

  return (
    <div data-wide className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8">
      <div className="hidden self-start lg:sticky lg:top-6 lg:block lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto">
        <ListsNav meta={meta} />
      </div>
      <div className="min-w-0">
        <div className="mb-4 lg:hidden">
          <Button
            variant="secondary"
            aria-expanded={open}
            aria-controls={open ? panel : undefined}
            onClick={() => setOpenOn(open ? undefined : pathname)}
            className="max-w-full"
          >
            <List aria-hidden="true" className="size-5 shrink-0" />
            <span className="truncate">{t("listsButton", { name: current })}</span>
            {open ? (
              <ChevronUp aria-hidden="true" className="size-4 shrink-0" />
            ) : (
              <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
            )}
          </Button>
          {open && (
            <div id={panel} className="mt-2 rounded-md border border-border bg-surface">
              <ListsNav meta={meta} onNavigate={() => setOpenOn(undefined)} />
            </div>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
