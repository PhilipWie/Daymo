"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";

// The current section is marked by a bar on phones and by weight and background in the sidebar.
const style =
  "relative flex min-h-(--bottom-bar-height) flex-col items-center justify-center gap-1 px-1 text-xs text-muted hover:text-text " +
  "aria-[current]:text-accent-ink aria-[current]:before:absolute aria-[current]:before:inset-x-2 aria-[current]:before:top-0 aria-[current]:before:border-t-2 aria-[current]:before:border-current " +
  "md:min-h-11 md:flex-row md:justify-start md:gap-3 md:rounded-item md:px-3 md:text-base md:hover:bg-surface-hover " +
  "md:aria-[current]:bg-accent-soft md:aria-[current]:text-accent-soft-ink md:aria-[current]:font-semibold md:aria-[current]:before:hidden";

export function NavLink({
  href,
  also = [],
  children,
}: {
  href: ComponentProps<typeof Link>["href"] & string;
  /** Pages of this section that are not below `href`. */
  also?: readonly string[];
  children: ReactNode;
}) {
  const pathname = usePathname();
  // "page" is the page itself, "true" the section of a page below it.
  const below = (href !== "/" && pathname.startsWith(`${href}/`)) || also.includes(pathname);
  const current = pathname === href ? "page" : below ? "true" : undefined;

  return (
    <Link href={href} aria-current={current} className={style}>
      {children}
    </Link>
  );
}
