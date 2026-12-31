import { Calendar, ListTodo, Settings, Sun, Timer } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { appName } from "@/lib/app";

import { NavLink } from "./nav-link";

const destinations = [
  { href: "/", key: "today", icon: Sun },
  { href: "/tasks", key: "tasks", icon: ListTodo, also: ["/trash", "/history"] },
  { href: "/calendar", key: "calendar", icon: Calendar },
  { href: "/focus", key: "focus", icon: Timer },
  { href: "/settings", key: "settings", icon: Settings },
] as const;

type AppShellProps = {
  children: ReactNode;
  /**
   * Place for quick add (M-TASK-04), reachable from every screen: above the navigation in the
   * sidebar, and floating above the bottom bar on phones. Nothing is rendered without it.
   * `--quick-add-space` in `globals.css` keeps the room that it covers on phones free.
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
        className="sr-only rounded-control bg-surface font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-[calc(0.5rem+env(safe-area-inset-left))] focus:z-30 focus:flex focus:min-h-11 focus:items-center focus:px-4"
      >
        {t("skip")}
      </a>
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:sticky md:inset-x-auto md:top-0 md:bottom-auto md:h-dvh md:w-[calc(15rem+env(safe-area-inset-left))] md:shrink-0 md:overflow-y-auto md:border-t-0 md:border-r md:pt-[calc(1.5rem+env(safe-area-inset-top))] md:pr-3 md:pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:pl-[calc(0.75rem+env(safe-area-inset-left))]">
        <p className="mb-6 hidden px-3 font-display text-xl font-bold md:block">{appName}</p>
        {quickAdd && (
          <div
            data-quick-add
            className="absolute right-[calc(1rem+env(safe-area-inset-right))] bottom-full mb-3 md:static md:mb-4"
          >
            {quickAdd}
          </div>
        )}
        <nav aria-label={t("navigation")}>
          <ul className="flex md:flex-col md:gap-1">
            {destinations.map(({ href, key, icon: Icon, ...rest }) => (
              <li key={href} className="flex-auto md:flex-none">
                <NavLink href={href} also={"also" in rest ? rest.also : undefined}>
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
        className="min-w-0 flex-1 pt-[calc(1.5rem+env(safe-area-inset-top))] pr-[calc(1rem+env(safe-area-inset-right))] pb-[calc(var(--bottom-bar-height)+var(--quick-add-space)+env(safe-area-inset-bottom)+2rem)] pl-[calc(1rem+env(safe-area-inset-left))] focus:outline-none md:pt-[calc(2.5rem+env(safe-area-inset-top))] md:pr-[calc(2.5rem+env(safe-area-inset-right))] md:pb-10 md:pl-10"
      >
        {/* A view with a column of its own marks itself with `data-wide`. */}
        <div className="mx-auto max-w-2xl has-data-wide:max-w-4xl">{children}</div>
      </main>
    </div>
  );
}
