"use client";

import type { ComponentProps, ReactNode } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { AppShell } from "@/components/shell/app-shell";
import { QuickAddKey } from "@/features/quick-add/quick-add-key";

import { SideLists } from "./side-lists";
import { useTaskState } from "./tasks-provider";
import type { Snapshot } from "./types";

type TaskShellProps = {
  snapshot: Snapshot;
  /** Handed on to the shell. */
  names?: ComponentProps<typeof AppShell>["names"];
  children: ReactNode;
};

/** The frame of the app, with the projects, tags and counts as they are now. */
export function TaskShell({ snapshot, names, children }: TaskShellProps) {
  const { meta } = useTaskState(snapshot);
  const { cover } = useChanges();
  // The tasks of the list of all tasks: of the top level, without archived projects.
  const openTasks = meta.projects.reduce(
    (sum, project) => (project.archived ? sum : sum + project.openCount),
    meta.inboxOpen,
  );

  return (
    <>
      <QuickAddKey />
      <AppShell
        openTasks={openTasks}
        names={names}
        lists={<SideLists meta={meta} />}
        onCover={cover}
      >
        {children}
      </AppShell>
    </>
  );
}
