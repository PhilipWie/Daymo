import { readSnapshot } from "@/features/tasks/snapshot";
import { TaskShell } from "@/features/tasks/task-shell";
import { requireSession } from "@/server/auth/session";

// Pages that must not show the navigation, such as the login, stay outside this group.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  // For a real redirect before the page starts to stream. The pages check again,
  // because a layout does not run again on navigation.
  await requireSession();
  // Without lists: only the projects, tags and counts of the navigation.
  return <TaskShell snapshot={await readSnapshot([])}>{children}</TaskShell>;
}
