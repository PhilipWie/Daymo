import { Search } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { buttonClass } from "@/components/ui/button-class";

/** In the header of a page, it is only its icon on phones. */
export function SearchLink({ href, inHeader }: { href: string; inHeader?: boolean }) {
  const t = useTranslations("Projects");
  return (
    <Link
      href={href}
      className={`${buttonClass("secondary")} ${inHeader ? "max-md:size-12 max-md:rounded-card max-md:bg-nav-hover max-md:px-0 max-md:text-on-accent" : ""}`}
    >
      <Search aria-hidden="true" className="size-4" />
      <span className={inHeader ? "max-md:sr-only" : undefined}>{t("search")}</span>
    </Link>
  );
}
