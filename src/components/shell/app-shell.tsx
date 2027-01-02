"use client";

import {
  Calendar,
  ListTodo,
  Search,
  Settings,
  Sun,
  Timer,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { Dialog } from "@/components/ui/dialog";
import { appName } from "@/lib/app";
import { useBackCloses } from "@/lib/changes/use-back-closes";

import { activeTab, currentOf } from "./active";
import { OpenListsContext } from "./lists-title";
import { Logo } from "./logo";
import { MenuLink, SheetContext } from "./menu-link";
import { MoreMenu } from "./more-menu";

const areas = [
  { href: "/", key: "today", icon: Sun },
  { href: "/tasks", key: "tasks", icon: ListTodo },
  { href: "/calendar", key: "calendar", icon: Calendar },
  { href: "/focus", key: "focus", icon: Timer },
] as const;

const icon = (Icon: LucideIcon) => <Icon aria-hidden="true" className="size-5" />;

type MenuSheetProps = {
  /** What the bars do not have. */
  menu: ReactNode;
  onCover: (on: boolean) => void;
  /** The page, whose title can open the sheet. */
  children: ReactNode;
};

/** What the bar and the tab bar do not have, opened from the title of a task page. */
function MenuSheet({ menu, onCover, children }: MenuSheetProps) {
  const t = useTranslations("Shell");
  // Open on one address only, so that following a link closes it.
  const address = `${usePathname()}?${useSearchParams()}`;
  const [openAt, setOpenAt] = useState<string>();
  if (openAt !== undefined && openAt !== address) setOpenAt(undefined);
  const open = openAt === address;
  const close = () => setOpenAt(undefined);
  useBackCloses(open, close);

  const cover = useEffectEvent(onCover);
  useEffect(() => {
    if (!open) return;
    cover(true);
    return () => cover(false);
  }, [open]);

  return (
    <>
      <OpenListsContext value={() => setOpenAt(address)}>{children}</OpenListsContext>
      <Dialog variant="sheet" open={open} onClose={close} title={t("menu")}>
        {open && (
          <SheetContext value={close}>
            <nav aria-label={t("menu")} className="mt-2 flex flex-col gap-6">
              {menu}
            </nav>
          </SheetContext>
        )}
      </Dialog>
    </>
  );
}

type AppShellProps = {
  children: ReactNode;
  /** Open tasks, shown next to all tasks. */
  openTasks: number;
  /** The projects and tags, shown in the menu of the lists. */
  lists: ReactNode;
  /** While that menu is open. */
  onCover: (open: boolean) => void;
  /** Stands for the name of an area, for a feature that says more there. */
  names?: Partial<Record<(typeof areas)[number]["key"], ReactNode>>;
};

// The ring of the page does not show on the bar.
const onNav = "[--focus-ring:var(--accent-ring)]";
const barItem = `flex min-h-14 w-full shrink-0 flex-col items-center justify-center gap-1 rounded-item px-0.5 py-1.5 text-[0.8125rem] font-medium hover:bg-nav-hover aria-[current]:bg-nav-active aria-[current]:font-semibold aria-[current]:text-nav-active-text ${onNav}`;

/** The frame of every page: a bar at the side from `md` up, a tab bar below that. */
export function AppShell({ children, openTasks, lists, onCover, names }: AppShellProps) {
  const t = useTranslations("Shell");
  const projects = useTranslations("Projects");
  const pathname = usePathname();

  return (
    <div data-plain-page className="min-h-dvh md:flex">
      <a
        href="#content"
        className="sr-only rounded-control bg-surface font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-[calc(0.5rem+env(safe-area-inset-left))] focus:z-30 focus:flex focus:min-h-11 focus:items-center focus:px-4"
      >
        {t("skip")}
      </a>
      {/* The bar. Above the page, so that its menu is. */}
      <div className="hidden md:sticky md:top-0 md:z-20 md:flex md:h-dvh md:w-[calc(5.75rem+env(safe-area-inset-left))] md:shrink-0 md:flex-col md:gap-4 md:overflow-y-auto md:bg-nav md:pt-[calc(1rem+env(safe-area-inset-top))] md:pr-2 md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:pl-[calc(0.5rem+env(safe-area-inset-left))] md:text-nav-text">
        <Link
          href="/"
          aria-label={t("home", { name: appName })}
          className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center self-center rounded-item hover:bg-nav-hover ${onNav}`}
        >
          <Logo />
        </Link>
        <nav aria-label={t("navigation")} className="flex flex-1 flex-col justify-between gap-4">
          <ul className="flex flex-col gap-1">
            {areas.map(({ href, key, icon: Icon }) => (
              <li key={href}>
                <Link href={href} aria-current={currentOf(href, pathname, activeTab)} className={barItem}>
                  {icon(Icon)}
                  {names?.[key] ?? t(key)}
                </Link>
              </li>
            ))}
          </ul>
          <MoreMenu className={barItem} />
        </nav>
      </div>
      {/* Its layers stay below the menu of the bar. Phones have menus above the tab bar. */}
      <div className="relative min-w-0 flex-1 md:isolate">
        <MenuSheet
          onCover={onCover}
          menu={
            <>
              <ul className="flex flex-col gap-0.5">
                <li className="flex">
                  <MenuLink
                    exact
                    href="/tasks"
                    icon={icon(ListTodo)}
                    name={t("allTasks")}
                    count={openTasks}
                    countText={projects("openTasks", { count: openTasks })}
                  />
                </li>
                <li className="flex">
                  <MenuLink exact href="/tasks/search" icon={icon(Search)} name={t("search")} />
                </li>
              </ul>
              {lists}
              <ul className="mt-auto">
                <li className="flex">
                  <MenuLink href="/settings" icon={icon(Settings)} name={t("settings")} />
                </li>
              </ul>
            </>
          }
        >
          <main
            id="content"
            tabIndex={-1}
            className="pt-[calc(1.5rem+env(safe-area-inset-top))] pr-[calc(1rem+env(safe-area-inset-right))] pb-[calc(var(--bottom-bar-height)+env(safe-area-inset-bottom)+2rem)] pl-[calc(1rem+env(safe-area-inset-left))] focus:outline-none md:pt-[calc(2.25rem+env(safe-area-inset-top))] md:pr-[calc(2.5rem+env(safe-area-inset-right))] md:pb-10 md:pl-10"
          >
            {/* Wider for a page that says so, such as the calendar. */}
            <div className="mx-auto md:max-w-3xl md:has-[[data-wide]]:max-w-7xl">{children}</div>
          </main>
        </MenuSheet>
      </div>
      <nav
        aria-label={t("navigation")}
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:hidden"
      >
        <ul className="flex">
          {areas.map(({ href, key, icon: Icon }) => (
            <li key={href} className="flex-auto">
              <Link
                href={href}
                aria-current={currentOf(href, pathname, activeTab)}
                className="flex min-h-(--bottom-bar-height) flex-col items-center justify-center gap-1 px-1 text-[0.8125rem] font-medium text-muted aria-[current]:font-semibold aria-[current]:text-accent-soft-ink"
              >
                {icon(Icon)}
                {names?.[key] ?? t(key)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
