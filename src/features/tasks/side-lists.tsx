"use client";

import { Archive, ArrowUpDown, Inbox, Plus, Settings2 } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { activeEntry } from "@/components/shell/active";
import { useChanges } from "@/components/changes/changes-provider";
import { MenuLink, useMenuLink } from "@/components/shell/menu-link";
import { searchPath } from "@/features/search/types";
import { toSearchParams } from "@/lib/task-search";

import { ColorDot } from "@/components/ui/color-dot";
import { OrderMenu } from "./order-menu";
import { inboxPath, projectPath, tagsPath } from "./paths";
import { sortItemClass } from "./subtasks";
import { useTasks } from "./tasks-provider";
import type { Meta, ProjectView } from "./types";

/** More tags than these are only on their page. */
const SHOWN_TAGS = 12;

const headingClass = "min-w-0 flex-1 px-3 text-sm font-semibold text-nav-muted";
const toolClass =
  "flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-item text-nav-muted hover:bg-nav-hover aria-pressed:bg-nav-hover aria-pressed:text-on-accent";

function ProjectLink({ project }: { project: ProjectView }) {
  const t = useTranslations("Projects");
  return (
    <MenuLink
      href={projectPath(project.id)}
      // On a chip of its own colour, so that it also shows on the active entry.
      icon={
        <span className="flex size-5 items-center justify-center rounded-full group-aria-[current]:bg-nav">
          <ColorDot color={project.color} onNav />
        </span>
      }
      name={project.name}
      count={project.openCount}
      countText={t("openTasks", { count: project.openCount })}
    />
  );
}

/** The Inbox, the projects and the tags, with what manages them. */
export function SideLists({ meta }: { meta: Meta }) {
  const t = useTranslations("Projects");
  const { openProject, reorderProject } = useTasks();
  const { announce } = useChanges();
  const [ordering, setOrdering] = useState(false);
  const entry = activeEntry(usePathname());
  const root = useRef<HTMLDivElement>(null);
  const tagLink = useMenuLink();
  const active = meta.projects.filter((project) => !project.archived);
  const archived = meta.projects.filter((project) => project.archived);
  const ids = active.map((project) => project.id);
  const inArchive = archived.some((project) => entry === projectPath(project.id));

  // With many projects, the current one may be out of sight.
  // A frame later, because the sheet around it is only shown after this effect.
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      root.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div ref={root} className="flex flex-col gap-6">
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center">
          <h2 className={headingClass}>{t("projects")}</h2>
          {active.length > 1 && (
            <button
              type="button"
              aria-label={t(ordering ? "doneOrdering" : "order")}
              title={t(ordering ? "doneOrdering" : "order")}
              aria-pressed={ordering}
              onClick={() => setOrdering(!ordering)}
              className={toolClass}
            >
              <ArrowUpDown aria-hidden="true" className="size-4" />
            </button>
          )}
          <button
            type="button"
            aria-label={t("newProject")}
            title={t("newProject")}
            onClick={() => openProject(null)}
            className={toolClass}
          >
            <Plus aria-hidden="true" className="size-4" />
          </button>
        </div>
        <ul>
          <li className="flex">
            <MenuLink
              href={inboxPath}
              icon={<Inbox aria-hidden="true" className="size-4" />}
              name={t("inbox")}
              count={meta.inboxOpen}
              countText={t("openTasks", { count: meta.inboxOpen })}
            />
          </li>
        </ul>
        {active.length > 0 && (
          <ul data-sort-list aria-label={t("projects")}>
            {active.map((project) => (
              <li
                key={project.id}
                data-sort-id={project.id}
                className={`flex items-center ${sortItemClass} data-dragging:bg-nav-hover! data-[drop=after]:after:border-accent-ring! data-[drop=before]:before:border-accent-ring!`}
              >
                {ordering && !project.pending && (
                  <OrderMenu
                    id={project.id}
                    title={project.name}
                    ids={ids}
                    announce={announce}
                    onMove={(after) => reorderProject(project.id, after)}
                    onNav
                  />
                )}
                <ProjectLink project={project} />
              </li>
            ))}
          </ul>
        )}
        {archived.length > 0 && (
          <details open={inArchive || undefined}>
            <summary className="flex min-h-11 cursor-pointer items-center gap-3 rounded-item px-3 text-nav-muted hover:bg-nav-hover">
              <Archive aria-hidden="true" className="mx-0.5 size-4 shrink-0" />
              {t("archived", { count: archived.length })}
            </summary>
            <ul aria-label={t("archivedList")}>
              {archived.map((project) => (
                <li key={project.id} className="flex">
                  <ProjectLink project={project} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center">
          <h2 className={headingClass}>{t("tags")}</h2>
          <Link
            {...tagLink}
            href={tagsPath}
            aria-label={t("manageTags")}
            title={t("manageTags")}
            className={toolClass}
          >
            <Settings2 aria-hidden="true" className="size-4" />
          </Link>
        </div>
        {meta.tags.length > 0 && (
          <ul aria-label={t("tags")} className="flex flex-wrap gap-x-1.5 px-2">
            {meta.tags.slice(0, SHOWN_TAGS).map((tag) => (
              <li key={tag.id} className="flex max-w-full">
                {/* Looks 32 px high, and is 44 px to touch. */}
                <Link
                  {...tagLink}
                  href={`${searchPath}?${toSearchParams({ tags: [tag.id] })}`}
                  className="group flex min-h-11 max-w-full min-w-11 items-center justify-center"
                >
                  <span className="flex min-h-8 items-center rounded-item bg-nav-hover px-2.5 text-sm break-all group-hover:text-on-accent">
                    #{tag.name}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {meta.tags.length > SHOWN_TAGS && (
          <Link
            {...tagLink}
            href={tagsPath}
            className="flex min-h-11 items-center rounded-item px-3 text-sm underline hover:bg-nav-hover"
          >
            {t("allTags", { count: meta.tags.length })}
          </Link>
        )}
      </div>
    </div>
  );
}
