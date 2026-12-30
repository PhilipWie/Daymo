import { Calendar, ListTodo, Settings, Sun, Timer } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { appName } from "@/lib/app";

import { NavLink } from "./nav-link";

const destinations = [
  { href: "/", key: "today", icon: Sun },
  { href: "/tasks", key: "tasks", icon: ListTodo },
  { href: "/calendar", key: "calendar", icon: Calendar },
  { href: "/focus", key: "focus", icon: Timer },
  { href: "/settings", key: "settings", icon: Settings },
] as const;

type AppShellProps = {
  children: ReactNode;
  /**
   * Place for quick add (M-TASK-04), reachable from every screen: above the navigation in the
   * sidebar, and floating above the bottom bar on phones. Nothing is rendered without it.
   * Once used on phones, add its height to the bottom padding of `main` and to the scroll
   * padding in `globals.css`.
   */
  quickAdd?: ReactNode;
};

/** The frame of every page: a sidebar from `md` up, a bottom bar below that. */
export function AppShell({ children, quickAdd }: AppShellProps) {
  const t = useTranslations("Shell");

  return (
    <div className="min-h-dvh md:flex">
      <a
        href="#content"
        className="sr-only rounded-md bg-surface font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-30 focus:flex focus:min-h-11 focus:items-center focus:px-4"
      >
        {t("skip")}
      </a>
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:sticky md:inset-x-auto md:top-0 md:bottom-auto md:h-dvh md:w-60 md:shrink-0 md:overflow-y-auto md:border-t-0 md:border-r md:px-3 md:py-6">
        <p className="mb-6 hidden px-3 text-lg font-semibold md:block">{appName}</p>
        {quickAdd && (
          <div className="absolute right-4 bottom-full mb-4 md:static">{quickAdd}</div>
        )}
        <nav aria-label={t("navigation")}>
          <ul className="flex md:flex-col md:gap-1">
            {destinations.map(({ href, key, icon: Icon }) => (
              <li key={href} className="flex-auto md:flex-none">
                <NavLink href={href}>
                  <Icon aria-hidden="true" className="size-5 shrink-0" />
                  {t(key)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <main
        id="content"
        tabIndex={-1}
        className="min-w-0 flex-1 px-4 pt-6 pb-[calc(var(--bottom-bar-height)+env(safe-area-inset-bottom)+2rem)] focus:outline-none md:px-10 md:pt-10 md:pb-10"
      >
        <div className="mx-auto max-w-2xl">{children}</div>
      </main>
    </div>
  );
}
