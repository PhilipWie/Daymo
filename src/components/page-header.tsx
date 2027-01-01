import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

import { PageTitle } from "./page-title";

type PageHeaderProps = ComponentProps<"h1"> & {
  /** The page that this one is reached from, linked above the title. */
  back?: { href: string; text: string };
  /** What follows right after the title, from `md` up. */
  beside?: ReactNode;
  /** Buttons beside the title. */
  actions?: ReactNode;
  /** A line below the title. */
  subtitle?: ReactNode;
  headerClassName?: string;
  /** Opens from the title, and stands outside of the heading. */
  popup?: ReactNode;
};

/** The title of a page, with what belongs beside it. */
export function PageHeader({
  back,
  beside,
  actions,
  subtitle,
  headerClassName = "",
  popup,
  children,
  ...title
}: PageHeaderProps) {
  return (
    <header className={`mb-6 ${headerClassName}`}>
      {back && (
        <div className="mb-1">
          <Link
            href={back.href}
            className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded-control pr-2 text-sm font-medium text-muted hover:underline"
          >
            <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
            {back.text}
          </Link>
        </div>
      )}
      <div className="flex min-h-12 items-center gap-3">
        <div className={`min-w-0 flex-1 break-words ${popup ? "relative" : ""}`}>
          {beside ? (
            <div className="md:-ml-1 md:flex md:items-center md:gap-2">
              <PageTitle {...title}>{children}</PageTitle>
              {/* Before what is beside, as the focus goes from the title into it. */}
              {popup}
              {beside}
            </div>
          ) : (
            <>
              <PageTitle {...title}>{children}</PageTitle>
              {popup}
            </>
          )}
        </div>
        {actions}
      </div>
      {subtitle && (
        <div className="mt-1 text-muted">{subtitle}</div>
      )}
    </header>
  );
}
