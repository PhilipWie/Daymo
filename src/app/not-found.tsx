import { SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

import { buttonClass } from "@/components/ui/button-class";
import { cardClass } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("NotFound");
  return { title: t("title") };
}

export default function NotFound() {
  const t = useTranslations("NotFound");

  return (
    <main className="flex min-h-dvh items-center justify-center pt-[env(safe-area-inset-top)] pr-[calc(1rem+env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[calc(1rem+env(safe-area-inset-left))]">
      <div className={`${cardClass} w-full max-w-md md:border-0`}>
        <ErrorState
          headingLevel={1}
          icon={SearchX}
          title={t("title")}
          description={t("description")}
          action={
            <Link href="/" className={buttonClass("secondary")}>
              {t("home")}
            </Link>
          }
        />
      </div>
    </main>
  );
}
