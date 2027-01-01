"use client";

// What the bar has no entry of its own for. A disclosure with links, not an ARIA menu.
import { Ellipsis, History, Settings, Trash2 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useDisclosure } from "@/components/ui/use-disclosure";

import { activeTab } from "./active";

const links = [
  { href: "/settings", icon: Settings },
  { href: "/trash", icon: Trash2 },
  { href: "/history", icon: History },
] as const;

export function MoreMenu({ className }: { className: string }) {
  const t = useTranslations("Shell");
  const trash = useTranslations("Trash");
  const history = useTranslations("History");
  const names = {
    "/settings": t("settings"),
    "/trash": trash("title"),
    "/history": history("title"),
  };
  const pathname = usePathname();
  const id = useId();
  const buttonId = useId();
  // Open on one address only, so that going elsewhere closes it.
  const [openAt, setOpenAt] = useState<string>();
  if (openAt !== undefined && openAt !== pathname) setOpenAt(undefined);
  const open = openAt === pathname;
  const onClose = () => setOpenAt(undefined);
  const close = useDisclosure({ open, id, buttonId, onClose });

  return (
    <>
      <button
        id={buttonId}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        // The section of the settings, trash and history.
        aria-current={activeTab(pathname) === "/settings" ? "true" : undefined}
        onClick={() => setOpenAt(open ? undefined : pathname)}
        // Above what closes the menu, so that it can close it too.
        className={`${className} cursor-pointer ${open ? "relative z-50" : ""}`}
      >
        <Ellipsis aria-hidden="true" className="size-5" />
        {t("more")}
      </button>
      {/* A press outside lands here, and so opens and creates nothing. */}
      {open && (
        <div data-menu-backdrop aria-hidden="true" onClick={close} className="fixed inset-0 z-40" />
      )}
      {/* Fixed, so that the bar, which scrolls, does not cut it off. */}
      <ul
        id={id}
        hidden={!open}
        aria-label={t("more")}
        // A press between the entries keeps the focus in the menu.
        tabIndex={-1}
        className="fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-[calc(6rem+env(safe-area-inset-left))] z-50 max-h-[calc(100dvh-1.5rem)] w-56 overflow-y-auto rounded-panel border border-border bg-surface p-1.5 text-text shadow-raised"
      >
        {open &&
          links.map(({ href, icon: Icon }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={pathname === href ? "page" : undefined}
                onClick={close}
                className="flex min-h-11 items-center gap-3 rounded-control px-4 font-medium hover:bg-surface-hover aria-[current]:bg-accent-soft aria-[current]:font-semibold aria-[current]:text-accent-soft-ink"
              >
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                {names[href]}
              </Link>
            </li>
          ))}
      </ul>
    </>
  );
}
