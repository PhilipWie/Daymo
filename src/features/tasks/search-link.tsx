import { Search } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { buttonClass } from "@/components/ui/button-class";

export function SearchLink({ href, className = "" }: { href: string; className?: string }) {
  const t = useTranslations("Projects");
  return (
    <Link href={href} className={`${buttonClass("secondary")} ${className}`}>
      <Search aria-hidden="true" className="size-4" />
      {t("search")}
    </Link>
  );
}
