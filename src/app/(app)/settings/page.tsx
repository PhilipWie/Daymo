import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { LanguageSwitch } from "@/components/language-switch";
import { PageTitle } from "@/components/page-title";
import { ThemeSwitch } from "@/components/theme-switch";
import { getUserTheme } from "@/theme/theme";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

export default async function SettingsPage() {
  const t = await getTranslations("Settings");

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <div className="mt-8 flex flex-col gap-8">
        <ThemeSwitch current={await getUserTheme()} />
        <LanguageSwitch />
      </div>
    </>
  );
}
