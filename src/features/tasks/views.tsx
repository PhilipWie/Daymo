"use client";

import { Archive, ArchiveRestore, FolderX, Pencil, Tags } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ListsTitle } from "@/components/shell/lists-title";
import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-class";
import { EmptyState } from "@/components/ui/empty-state";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { searchPath } from "@/features/search/types";

import { ColorDot } from "@/components/ui/color-dot";
import { OrphanSubtasks } from "./orphan-subtasks";
import { inboxPath, trashPath } from "./paths";
import { SearchLink } from "./search-link";
import { TaskList } from "./task-list";
import { useTaskState, useTasks } from "./tasks-provider";
import { inbox, type Snapshot } from "./types";

type ViewProps = {
  /** As the server rendered the page. */
  snapshot: Snapshot;
  timeZone: string;
  /** The server's time, for the first render. */
  now: number;
};

export function InboxView({ snapshot, ...props }: ViewProps) {
  const t = useTranslations("Tasks");
  const state = useTaskState(snapshot, inbox);

  return (
    <>
      <PageHeader
        actions={
          <>
            <SearchLink href={searchPath} className="max-md:hidden" />
            <HeaderQuickAdd />
          </>
        }
        subtitle={<h2>{t("inbox")}</h2>}
        wideSubtitle
      >
        <ListsTitle name={t("inbox")}>{t("title")}</ListsTitle>
      </PageHeader>
      <TaskList list={inbox} state={state} {...props} />
    </>
  );
}

/** For an address that names no project, and for one that went to the trash. */
export function ProjectNotFound() {
  const t = useTranslations("Projects");
  const tasks = useTranslations("Tasks");
  // What could not be added to its tasks is still here.
  const id = String(useParams().id ?? "").toLowerCase();
  return (
    <>
      {/* From `md` up, the title is only read out. */}
      <PageHeader headerClassName="md:sr-only" actions={<HeaderQuickAdd />}>
        <ListsTitle name={tasks("title")}>{t("notFoundTitle")}</ListsTitle>
      </PageHeader>
      <OrphanSubtasks list={id} />
      <EmptyState
        icon={FolderX}
        title={t("notFoundTitle")}
        description={t("notFoundDescription")}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Link data-home href={inboxPath} className={buttonClass()}>
              {t("backToInbox")}
            </Link>
            <Link href={trashPath} className={buttonClass("secondary")}>
              {t("toTrash")}
            </Link>
          </div>
        }
      />
    </>
  );
}

export function ProjectPage({ id, snapshot, ...props }: ViewProps & { id: string }) {
  const t = useTranslations("Projects");
  const state = useTaskState(snapshot, id);
  const { openProject, archive } = useTasks();
  const project = state.meta.projects.find((other) => other.id === id);
  if (!project) return <ProjectNotFound />;

  return (
    <>
      <PageHeader
        actions={<HeaderQuickAdd />}
        subtitle={
          <p className="flex items-center gap-2">
            <ColorDot color={project.color} className="size-3" />
            {t("project")}
          </p>
        }
      >
        <ListsTitle name={project.name} />
      </PageHeader>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          aria-disabled={project.pending}
          onClick={() => openProject(project.id)}
        >
          <Pencil aria-hidden="true" className="size-4" />
          {t("edit")}
        </Button>
        <Button
          variant="secondary"
          aria-disabled={project.pending}
          onClick={() => archive(project.id, !project.archived)}
        >
          {project.archived ? (
            <ArchiveRestore aria-hidden="true" className="size-4" />
          ) : (
            <Archive aria-hidden="true" className="size-4" />
          )}
          {t(project.archived ? "unarchive" : "archive")}
        </Button>
        {/* Searches in this project. */}
        <SearchLink href={`${searchPath}?project=${id}`} />
      </div>
      {project.archived && <p className="mt-3 text-muted">{t("isArchived")}</p>}
      <TaskList key={id} list={id} state={state} {...props} />
    </>
  );
}

export function TagsPage({ snapshot }: { snapshot: Snapshot }) {
  const t = useTranslations("Projects");
  const state = useTaskState(snapshot);
  const { openTag } = useTasks();
  const { tags } = state.meta;

  return (
    <>
      <PageHeader actions={<HeaderQuickAdd />}>
        <ListsTitle name={t("tags")} />
      </PageHeader>
      {tags.length === 0 ? (
        <EmptyState icon={Tags} title={t("noTags")} description={t("noTagsDescription")} />
      ) : (
        <ul aria-label={t("tags")} className="mt-6">
          {tags.map((tag) => (
            <li key={tag.id} className="flex items-center gap-3 border-b border-border py-1">
              <span className="min-w-0 flex-1 py-2 break-words">{tag.name}</span>
              <span className="text-sm text-muted">{t("tasks", { count: tag.taskCount })}</span>
              <Button
                variant="quiet"
                aria-label={t("editTagNamed", { name: tag.name })}
                aria-disabled={tag.pending}
                onClick={() => openTag(tag.id)}
                className="px-0!"
              >
                <Pencil aria-hidden="true" className="size-5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
