import { AppShell } from "@/components/shell/app-shell";

// Pages that must not show the navigation, such as the login, stay outside this group.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return <AppShell>{children}</AppShell>;
}
