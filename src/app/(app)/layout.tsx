import { AppShell } from "@/components/shell/app-shell";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import { TrashProvider } from "@/features/trash/trash-provider";
import { requireSession } from "@/server/auth/session";

// Pages that must not show the navigation, such as the login, stay outside this group.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  // For a real redirect before the page starts to stream. The pages check again,
  // because a layout does not run again on navigation.
  await requireSession();
  // Above the views, so that input and changes on their way survive navigation.
  return (
    <TasksProvider>
      <TrashProvider>
        <AppShell>{children}</AppShell>
      </TrashProvider>
    </TasksProvider>
  );
}
