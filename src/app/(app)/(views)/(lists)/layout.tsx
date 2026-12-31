import type { ReactNode } from "react";

import { ListsFrame } from "@/features/tasks/lists-frame";
import { readSnapshot } from "@/features/tasks/snapshot";
import { requireSession } from "@/server/auth/session";

/** The task views and the trash share the navigation between the lists. */
export default async function ListsLayout({ children }: { children: ReactNode }) {
  await requireSession();
  // Without lists: only what the navigation between them needs.
  return <ListsFrame snapshot={await readSnapshot([])}>{children}</ListsFrame>;
}
