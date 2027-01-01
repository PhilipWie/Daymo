import type { Viewport } from "next";

import { FocusNavLabel } from "@/features/focus/focus-nav-label";
import { readFocusSnapshot } from "@/features/focus/snapshot";
import { readSnapshot } from "@/features/tasks/snapshot";
import { TaskShell } from "@/features/tasks/task-shell";
import { themeColorEntries } from "@/lib/theme";
import { requireSession } from "@/server/auth/session";
import { getUserColorSet, getUserTheme } from "@/theme/theme";

// Replaces the theme colour of the root layout: these pages are white on phones.
export async function generateViewport(): Promise<Viewport> {
  await requireSession();
  const [theme, color] = [await getUserTheme(), await getUserColorSet()];
  return { themeColor: themeColorEntries(theme, color, { plain: true }) };
}

// Pages that must not show the navigation, such as the login, stay outside this group.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  // For a real redirect before the page starts to stream. The pages check again,
  // because a layout does not run again on navigation.
  const session = await requireSession();
  const focus = await readFocusSnapshot(session);
  // Without lists: only the projects, tags and counts of the navigation.
  return (
    <TaskShell
      snapshot={await readSnapshot(session, [])}
      names={{ focus: <FocusNavLabel initial={focus} /> }}
    >
      {children}
    </TaskShell>
  );
}
