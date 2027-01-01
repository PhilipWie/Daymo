"use client";

import {
  Calendar,
  ListTodo,
  Menu,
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
import { Logo } from "./logo";
import { MenuLink, SheetContext } from "./menu-link";

const areas = [
  { href: "/", key: "today", icon: Sun },
  { href: "/tasks", key: "tasks", icon: ListTodo },
  { href: "/calendar", key: "calendar", icon: Calendar },
  { href: "/focus", key: "focus", icon: Timer },
] as const;

const icon = (Icon: LucideIcon) => <Icon aria-hidden="true" className="size-5" />;

/** The settings, at the end of the menu. Trash and history are reached from there. */
function MoreLinks() {
  const t = useTranslations("Shell");
  return (
    <ul className="mt-auto flex flex-col gap-0.5">
      <li className="flex">
        <MenuLink href="/settings" icon={icon(Settings)} name={t("settings")} />
      </li>
    </ul>
  );
}

type MenuSheetProps = {
  children: ReactNode;
  onCover: (on: boolean) => void;
  /** Without its button, on a page that has its own way to the settings. */
  hidden?: boolean;
};

/** Below `md`: everything that the tab bar does not have. */
function MenuSheet({ children, onCover, hidden }: MenuSheetProps) {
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
      {/* On the coloured header of a page. Its focus ring is inside, so that it
          also shows where a page has no header. */}
      {!hidden && (
        <button
          type="button"
          aria-label={t("menu")}
          aria-haspopup="dialog"
          onClick={() => setOpenAt(address)}
          className="absolute top-[calc(1.5rem+env(safe-area-inset-top))] right-[calc(1rem+env(safe-area-inset-right))] z-10 flex size-12 cursor-pointer items-center justify-center rounded-card bg-nav-hover text-on-accent focus-visible:-outline-offset-6 focus-visible:outline-accent-ring md:hidden"
        >
          <Menu aria-hidden="true" className="size-5" />
        </button>
      )}
      <Dialog variant="sheet" open={open} onClose={close} title={t("menu")}>
        {/* Only while open: the sidebar has the same links. */}
        {open && (
          <SheetContext value={close}>
            <nav aria-label={t("menu")} className="mt-2 flex flex-col gap-6">
              {children}
            </nav>
          </SheetContext>
        )}
      </Dialog>
    </>
  );
}

type AppShellProps = {
  children: ReactNode;
  /** Open tasks, shown next to the tasks. */
  openTasks: number;
  /** The projects and tags, shown in the sidebar and in the menu of the phone. */
  lists: ReactNode;
  /** While the menu of the phone is open. */
  onCover: (open: boolean) => void;
  /**
   * Place for quick add (M-TASK-04), reachable from every screen: in the sidebar, and
   * floating above the tab bar on phones, where Today and the calendar have their own
   * way instead.
   * Nothing is rendered without it.
   * `--quick-add-space` in `globals.css` keeps the room that it covers on phones free.
   */
  quickAdd?: ReactNode;
  /** Stands for the name of an area, for a feature that says more there. */
  names?: Partial<Record<(typeof areas)[number]["key"], ReactNode>>;
};

/** The frame of every page: a sidebar from `md` up, a tab bar and a menu below that. */
export function AppShell({ children, openTasks, lists, onCover, quickAdd, names }: AppShellProps) {
  const t = useTranslations("Shell");
  const projects = useTranslations("Projects");
  const pathname = usePathname();
  // On phones, Today and the calendar have their own ways to quick add and no
  // menu button in their header.
  const plain = pathname === "/" || pathname === "/calendar";

  return (
    <div className="min-h-dvh md:flex">
      <a
        href="#content"
        className="sr-only rounded-control bg-surface font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-[calc(0.5rem+env(safe-area-inset-left))] focus:z-30 focus:flex focus:min-h-11 focus:items-center focus:px-4"
      >
        {t("skip")}
      </a>
      {/* The sidebar. */}
      <div className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-[calc(15.75rem+env(safe-area-inset-left))] md:shrink-0 md:flex-col md:gap-6 md:overflow-y-auto md:bg-nav md:pt-[calc(1.75rem+env(safe-area-inset-top))] md:pr-4 md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:pl-[calc(1rem+env(safe-area-inset-left))] md:text-nav-text md:[--focus-ring:var(--accent-ring)]">
        <Link
          href="/"
          aria-label={t("home", { name: appName })}
          className="hidden min-h-11 shrink-0 items-center gap-2.5 rounded-item px-3 font-display text-[1.4375rem] font-bold text-on-accent hover:bg-nav-hover md:flex"
        >
          <Logo />
          {appName}
        </Link>
        {/* Also on Today and the calendar on phones, where it is not seen, for its key. */}
        {quickAdd && <div>{quickAdd}</div>}
        <nav aria-label={t("navigation")} className="hidden flex-1 flex-col gap-6 md:flex">
          <ul className="flex flex-col gap-0.5">
            {areas.map(({ href, key, icon: Icon }) => (
              <li key={href} className="flex">
                <MenuLink
                  href={href}
                  icon={icon(Icon)}
                  name={names?.[key] ?? t(key)}
                  count={key === "tasks" ? openTasks : undefined}
                  countText={projects("openTasks", { count: openTasks })}
                />
              </li>
            ))}
          </ul>
          {lists}
          <MoreLinks />
        </nav>
      </div>
      <div className="relative min-w-0 flex-1">
        <MenuSheet onCover={onCover} hidden={plain}>
          {lists}
          <MoreLinks />
        </MenuSheet>
        <main
          id="content"
          tabIndex={-1}
          className="pt-[calc(1.5rem+env(safe-area-inset-top))] pr-[calc(1rem+env(safe-area-inset-right))] pb-[calc(var(--bottom-bar-height)+var(--quick-add-space)+env(safe-area-inset-bottom)+2rem)] pl-[calc(1rem+env(safe-area-inset-left))] focus:outline-none md:pt-[calc(2.25rem+env(safe-area-inset-top))] md:pr-[calc(2.5rem+env(safe-area-inset-right))] md:pb-10 md:pl-10"
        >
          {/* Wider for a page that says so, such as the calendar. */}
          <div className="mx-auto md:max-w-3xl md:has-[[data-wide]]:max-w-6xl">{children}</div>
        </main>
      </div>
      {/* On phones it follows the content, also with the keyboard. A second one,
          as the one of the sidebar comes first there. */}
      {quickAdd && !plain && (
        <div
          data-quick-add
          className="fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(var(--bottom-bar-height)+env(safe-area-inset-bottom)+0.75rem)] z-10 md:hidden"
        >
          {quickAdd}
        </div>
      )}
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
