"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";

// The current page is marked by a bar on phones and by weight and background in the sidebar.
const style =
  "relative flex min-h-(--bottom-bar-height) flex-col items-center justify-center gap-1 px-1 text-xs text-muted hover:text-text " +
  "aria-[current=page]:text-accent aria-[current=page]:before:absolute aria-[current=page]:before:inset-x-2 aria-[current=page]:before:top-0 aria-[current=page]:before:border-t-2 aria-[current=page]:before:border-current " +
  "md:min-h-11 md:flex-row md:justify-start md:gap-3 md:rounded-md md:px-3 md:text-base md:hover:bg-accent-soft " +
  "md:aria-[current=page]:bg-accent-soft md:aria-[current=page]:font-semibold md:aria-[current=page]:before:hidden";

export function NavLink({
  href,
  children,
}: {
  href: ComponentProps<typeof Link>["href"];
  children: ReactNode;
}) {
  const current = usePathname() === href;

  return (
    <Link href={href} aria-current={current ? "page" : undefined} className={style}>
      {children}
    </Link>
  );
}
