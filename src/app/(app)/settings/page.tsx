import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { ApiTokens } from "@/components/account/api-tokens";
import { PasswordForm } from "@/components/account/password-form";
import { SessionActions } from "@/components/account/session-actions";
import { ColorSwitch } from "@/components/color-switch";
import { LanguageSwitch } from "@/components/language-switch";
import { PageHeader } from "@/components/page-header";
import { RecordLinks } from "@/components/record-links";
import { ThemeSwitch } from "@/components/theme-switch";
import { TimeZoneSetting } from "@/components/time-zone-setting";
import { Section } from "@/components/ui/card";
import { AssistantSettings } from "@/features/assistant/assistant-settings";
import { HeaderQuickAdd } from "@/features/quick-add/header-quick-add";
import { LengthSettings } from "@/features/focus/length-settings";
import { readFocusSnapshot } from "@/features/focus/snapshot";
import { appName } from "@/lib/app";
import { formatDateTime } from "@/lib/format";
import { timeZoneOptions } from "@/lib/time-zone";
import { requireSession } from "@/server/auth/session";
import { listApiTokens } from "@/server/services/api-tokens";
import { readAssistantSettings } from "@/server/services/assistant-settings";
import { getUserTimeZone } from "@/server/services/user-settings";
import { getUserColorSet, getUserTheme } from "@/theme/theme";

import { setTimeZone } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const session = await requireSession();
  const t = await getTranslations("Settings");
  const app = await getTranslations("Metadata");
  const timeZone = await getUserTimeZone(session);
  const focus = await readFocusSnapshot(session);
  const { logout } = await searchParams;
  const zones = await getTranslations("TimeZone");
  const locale = await getLocale();
  const when = (instant: Date) => formatDateTime(instant, { locale, timeZone });
  // Formatted here, so that server and browser show the same.
  const tokens = (await listApiTokens(session)).map((token) => ({
    id: token.id,
    name: token.name,
    scope: token.scope,
    created: when(token.createdAt),
    lastUsed: token.lastUsedAt && when(token.lastUsedAt),
    revoked: token.revokedAt && when(token.revokedAt),
  }));
  // Named here, so that the offsets are the same on server and browser.
  const timeZones = timeZoneOptions(
    timeZone,
    new Date(),
    (zone) => zones(`city.${zone}`),
    locale,
  );

  return (
    <>
      <PageHeader actions={<HeaderQuickAdd />}>{t("title")}</PageHeader>
      <div className="flex flex-col gap-8">
        <Section title={t("appearance")}>
          <ThemeSwitch current={await getUserTheme()} />
          <ColorSwitch current={await getUserColorSet()} />
          <LanguageSwitch />
          <TimeZoneSetting current={timeZone} options={timeZones} action={setTimeZone} />
        </Section>
        <LengthSettings initial={focus} />
        <AssistantSettings initial={await readAssistantSettings(session)} />
        <ApiTokens tokens={tokens} username={session.username} />
        <RecordLinks />
        <PasswordForm username={session.username} />
        <SessionActions failed={logout === "failed"} />
        <Section title={t("about", { name: appName })}>
          <div className="px-3.5 py-2.5">
            <p>{app("description")}</p>
            <p className="text-sm text-muted">{t("license")}</p>
          </div>
        </Section>
      </div>
    </>
  );
}
