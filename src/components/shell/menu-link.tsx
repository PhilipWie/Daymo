"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLocale } from "next-intl";
import { createContext, useContext, type MouseEvent, type ReactNode } from "react";

import { formatNumber } from "@/lib/format";

import { currentOf } from "./active";

/** Set around the menu of the phone, with how to close it. */
export const SheetContext = createContext<(() => void) | null>(null);

/**
 * For every link of the menu. In the sheet of the phone, a link takes the place
 * of the history entry of the sheet, and one to the page on screen only closes it.
 */
export function useMenuLink() {
  const close = useContext(SheetContext);
  if (!close) return {};
  return {
    replace: true,
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      const { pathname, search } = window.location;
      if (event.currentTarget.getAttribute("href") !== pathname + search) return;
      event.preventDefault();
      close();
    },
  };
}

type MenuLinkProps = {
  href: string;
  icon: ReactNode;
  name: ReactNode;
  count?: number;
  /** The count in words, for screen readers. */
  countText?: string;
  /** Current only on its own page, not on those below it. */
  exact?: boolean;
};

export function MenuLink({ href, icon, name, count, countText, exact }: MenuLinkProps) {
  const locale = useLocale();
  const pathname = usePathname();
  const own = pathname === href ? "page" : undefined;
  const current = exact ? own : currentOf(href, pathname);

  return (
    <Link
      {...useMenuLink()}
      href={href}
      aria-current={current}
      className="group flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-item px-3 py-1 hover:bg-nav-hover aria-[current]:bg-nav-active aria-[current]:font-semibold aria-[current]:text-nav-active-text"
    >
      <span className="flex size-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="line-clamp-2 min-w-0 flex-1 break-words">{name}</span>
      {count !== undefined && count > 0 && (
        <span className="text-sm font-normal text-nav-muted tabular-nums group-aria-[current]:text-nav-active-text">
          <span aria-hidden="true">{formatNumber(count, { locale })}</span>
          <span className="sr-only">{countText}</span>
        </span>
      )}
    </Link>
  );
}
