"use client";

import type { ReactNode } from "react";

import { AppShell } from "@/components/shell/app-shell";
import { QuickAddButton } from "@/features/quick-add/quick-add-button";

import { SideLists } from "./side-lists";
import { useTaskState, useTasks } from "./tasks-provider";
import type { Snapshot } from "./types";

/** The frame of the app, with the projects, tags and counts as they are now. */
export function TaskShell({ snapshot, children }: { snapshot: Snapshot; children: ReactNode }) {
  const { meta } = useTaskState(snapshot);
  const { cover } = useTasks();
  // Of the top level, in all projects, also archived ones, and in the Inbox.
  const openTasks = meta.projects.reduce((sum, project) => sum + project.openCount, meta.inboxOpen);

  return (
    <AppShell
      openTasks={openTasks}
      lists={<SideLists meta={meta} />}
      onCover={cover}
      quickAdd={<QuickAddButton />}
    >
      {children}
    </AppShell>
  );
}
