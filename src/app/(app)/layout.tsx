import { AppShell } from "@/components/shell/app-shell";
import { QuickAddButton } from "@/features/quick-add/quick-add-button";
import { requireSession } from "@/server/auth/session";

// Pages that must not show the navigation, such as the login, stay outside this group.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  // For a real redirect before the page starts to stream. The pages check again,
  // because a layout does not run again on navigation.
  await requireSession();
  return <AppShell quickAdd={<QuickAddButton />}>{children}</AppShell>;
}
