import { ChevronRight, History, Trash2 } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Section, settingClass } from "@/components/ui/card";

const pages = [
  { href: "/trash", key: "trash", title: "Trash", icon: Trash2 },
  { href: "/history", key: "history", title: "History", icon: History },
] as const;

/** In the settings, the way to trash and history (M-SAFE-01, M-SAFE-02). */
export function RecordLinks() {
  const t = useTranslations("Settings.records");
  const titles = useTranslations();

  return (
    <Section title={t("title")}>
      <ul>
        {pages.map(({ href, key, title, icon: Icon }) => (
          <li key={href}>
            <Link href={href} className={`${settingClass} rounded-item hover:bg-surface-hover`}>
              <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 break-words">
                <span className="block font-medium">{titles(`${title}.title`)}</span>
                <span className="block text-sm text-muted">{t(key)}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
