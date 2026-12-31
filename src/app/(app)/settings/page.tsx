import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PasswordForm } from "@/components/account/password-form";
import { SessionActions } from "@/components/account/session-actions";
import { LanguageSwitch } from "@/components/language-switch";
import { PageHeader } from "@/components/page-header";
import { ThemeSwitch } from "@/components/theme-switch";
import { TimeZoneSetting } from "@/components/time-zone-setting";
import { timeZoneNames } from "@/lib/time-zone";
import { requireSession } from "@/server/auth/session";
import { getUserTimeZone } from "@/server/services/user-settings";
import { getUserTheme } from "@/theme/theme";

import { setTimeZone } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const session = await requireSession();
  const t = await getTranslations("Settings");
  const timeZone = await getUserTimeZone(session);
  const { logout } = await searchParams;

  return (
    <>
      <PageHeader>{t("title")}</PageHeader>
      <div className="flex flex-col gap-8">
        <ThemeSwitch current={await getUserTheme()} />
        <LanguageSwitch />
        <TimeZoneSetting current={timeZone} zones={timeZoneNames(timeZone)} action={setTimeZone} />
        <PasswordForm username={session.username} />
        <SessionActions failed={logout === "failed"} />
      </div>
    </>
  );
}
