"use client";

import { Archive, ArrowUpDown, History, Inbox, Plus, Search, Tags, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { historyPath } from "@/features/history/paths";
import { searchPath } from "@/features/search/types";
import { formatNumber } from "@/lib/format";

import { ColorDot } from "./color-dot";
import { OrderMenu } from "./order-menu";
import { sortItemClass } from "./subtasks";
import { useTasks } from "./tasks-provider";
import type { Meta, ProjectView } from "./types";

export const projectPath = (id: string) => `/tasks/projects/${id}` as const;
export const tagsPath = "/tasks/tags";
export const trashPath = "/trash";

const linkClass =
  "flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-item px-3 py-1 hover:bg-surface-hover aria-[current]:bg-accent-soft aria-[current]:text-accent-soft-ink aria-[current]:font-semibold";

type ItemProps = {
  href: string;
  icon: ReactNode;
  name: string;
  count?: number;
  onNavigate?: () => void;
};

function ListLink({ href, icon, name, count, onNavigate }: ItemProps) {
  const t = useTranslations("Projects");
  const locale = useLocale();
  const current = usePathname() === href ? "page" : undefined;

  return (
    <Link href={href} aria-current={current} onClick={onNavigate} className={linkClass}>
      {icon}
      <span className="line-clamp-2 min-w-0 flex-1 break-words">{name}</span>
      {count !== undefined && count > 0 && (
        <span className="text-sm font-normal text-muted tabular-nums">
          <span aria-hidden="true">{formatNumber(count, { locale })}</span>
          <span className="sr-only">
            {t("openTasks", { count })}
          </span>
        </span>
      )}
    </Link>
  );
}

/** The search, the Inbox, the projects, the tags, the trash and the history: the way around the tasks. */
export function ListsNav({ meta, onNavigate }: { meta: Meta; onNavigate?: () => void }) {
  const t = useTranslations("Projects");
  const searchTitle = useTranslations("Search")("title");
  const { openProject, reorderProject, announce } = useTasks();
  const [ordering, setOrdering] = useState(false);
  const pathname = usePathname();
  const nav = useRef<HTMLElement>(null);
  const active = meta.projects.filter((project) => !project.archived);
  const archived = meta.projects.filter((project) => project.archived);
  const ids = active.map((project) => project.id);
  const inArchive = archived.some((project) => pathname === projectPath(project.id));

  // With many projects, the current one may be out of sight.
  useEffect(() => {
    nav.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, []);

  const item = (project: ProjectView) => (
    <ListLink
      href={projectPath(project.id)}
      icon={<ColorDot color={project.color} />}
      name={project.name}
      count={project.openCount}
      onNavigate={onNavigate}
    />
  );

  return (
    <nav ref={nav} aria-label={t("lists")} className="flex flex-col gap-2 p-1">
      <ul>
        <li className="flex">
          <ListLink
            href={searchPath}
            icon={<Search aria-hidden="true" className="size-4 shrink-0" />}
            name={searchTitle}
            onNavigate={onNavigate}
          />
        </li>
        <li className="flex">
          <ListLink
            href="/tasks"
            icon={<Inbox aria-hidden="true" className="size-4 shrink-0" />}
            name={t("inbox")}
            count={meta.inboxOpen}
            onNavigate={onNavigate}
          />
        </li>
      </ul>
      {active.length > 0 && (
        <ul data-sort-list aria-label={t("projects")} className="border-t border-border pt-2">
          {active.map((project) => (
            <li
              key={project.id}
              data-sort-id={project.id}
              className={`flex items-center ${sortItemClass}`}
            >
              {ordering && !project.pending && (
                <OrderMenu
                  id={project.id}
                  title={project.name}
                  ids={ids}
                  announce={announce}
                  onMove={(after) => reorderProject(project.id, after)}
                />
              )}
              {item(project)}
            </li>
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <details open={inArchive || undefined} className="border-t border-border pt-2">
          <summary className="flex min-h-11 cursor-pointer items-center gap-3 rounded-item px-3 text-muted">
            <Archive aria-hidden="true" className="size-4 shrink-0" />
            {t("archived", { count: archived.length })}
          </summary>
          <ul aria-label={t("archivedList")}>
            {archived.map((project) => (
              <li key={project.id} className="flex">
                {item(project)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="flex flex-col items-start border-t border-border pt-2">
        <Button variant="quiet" className="px-3!" onClick={() => openProject(null)}>
          <Plus aria-hidden="true" className="size-4" />
          {t("newProject")}
        </Button>
        {active.length > 1 && (
          <Button
            variant="quiet"
            className="px-3!"
            aria-pressed={ordering}
            onClick={() => setOrdering(!ordering)}
          >
            <ArrowUpDown aria-hidden="true" className="size-4" />
            {t(ordering ? "doneOrdering" : "order")}
          </Button>
        )}
      </div>
      <ul className="border-t border-border pt-2">
        <li className="flex">
          <ListLink
            href={tagsPath}
            icon={<Tags aria-hidden="true" className="size-4 shrink-0" />}
            name={t("tags")}
            onNavigate={onNavigate}
          />
        </li>
        <li className="flex">
          <ListLink
            href={trashPath}
            icon={<Trash2 aria-hidden="true" className="size-4 shrink-0" />}
            name={t("trashList")}
            onNavigate={onNavigate}
          />
        </li>
        <li className="flex">
          <ListLink
            href={historyPath}
            icon={<History aria-hidden="true" className="size-4 shrink-0" />}
            name={t("historyList")}
            onNavigate={onNavigate}
          />
        </li>
      </ul>
    </nav>
  );
}
