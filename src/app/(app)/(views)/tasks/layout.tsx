import { ListsFrame } from "@/features/tasks/lists-frame";
import { readSnapshot } from "@/features/tasks/snapshot";
import { requireSession } from "@/server/auth/session";

export default async function TasksLayout({ children }: LayoutProps<"/tasks">) {
  await requireSession();
  // Without lists: only what the navigation between them needs.
  return <ListsFrame snapshot={await readSnapshot([])}>{children}</ListsFrame>;
}
