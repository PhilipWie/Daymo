import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

import { PageTitle } from "./page-title";

type PageHeaderProps = ComponentProps<"h1"> & {
  /** The page that this one is reached from, linked above the title. */
  back?: { href: string; text: string };
  /** Buttons beside the title. */
  actions?: ReactNode;
  /** A line below the title. */
  subtitle?: ReactNode;
  /** On phones without the coloured band, and so without the menu button. */
  plain?: boolean;
  headerClassName?: string;
  /** Opens from the title, and stands outside of the heading. */
  popup?: ReactNode;
};

/**
 * The title of a page. On phones it is a header in the colour of the navigation,
 * across the whole width, with room at its end for the menu button of the shell.
 * A `plain` one stays on the background of the page.
 */
export function PageHeader({
  back,
  actions,
  subtitle,
  plain,
  headerClassName = "",
  popup,
  children,
  ...title
}: PageHeaderProps) {
  return (
    <header
      className={`${
        plain
          ? "mb-6"
          : "-mt-[calc(1.5rem+env(safe-area-inset-top))] mr-[calc(-1rem-env(safe-area-inset-right))] mb-6 ml-[calc(-1rem-env(safe-area-inset-left))] rounded-b-hero bg-nav pt-[calc(1.5rem+env(safe-area-inset-top))] pr-[calc(1rem+env(safe-area-inset-right))] pb-5 pl-[calc(1.25rem+env(safe-area-inset-left))] text-on-accent max-md:[--focus-ring:var(--accent-ring)] md:m-0 md:mb-6 md:rounded-none md:bg-transparent md:p-0 md:text-text"
      } ${headerClassName}`}
    >
      {back && (
        <div className="mb-1 pr-15 md:pr-0">
          <Link
            href={back.href}
            className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded-control pr-2 text-sm font-medium text-nav-text hover:underline md:text-muted"
          >
            <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
            {back.text}
          </Link>
        </div>
      )}
      <div className={`flex min-h-12 items-center gap-3 ${plain ? "" : "pr-15 md:pr-0"}`}>
        <div className={`min-w-0 flex-1 break-words ${popup ? "relative" : ""}`}>
          <PageTitle {...title}>{children}</PageTitle>
          {popup}
        </div>
        {actions}
      </div>
      {subtitle && (
        <div className={`mt-1 ${plain ? "text-muted" : "text-nav-text md:text-muted"}`}>
          {subtitle}
        </div>
      )}
    </header>
  );
}
