import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";

import { ReloadAfterLogout } from "@/components/account/reload-after-logout";
import { ChangesProvider } from "@/components/changes/changes-provider";
import { PwaSetup } from "@/components/pwa-setup";
import { AssistantProvider } from "@/features/assistant/assistant-provider";
import { CalendarProvider } from "@/features/calendar/calendar-provider";
import { FocusProvider } from "@/features/focus/focus-provider";
import { TasksProvider } from "@/features/tasks/tasks-provider";
import { TrashProvider } from "@/features/trash/trash-provider";
import { appName } from "@/lib/app";
import { themeColors } from "@/lib/theme";
import { getUserColorSet, getUserTheme } from "@/theme/theme";

import { fontClassName } from "./fonts";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");
  return {
    title: { default: appName, template: `%s · ${appName}` },
    description: t("description"),
    icons: { icon: "/icons/icon.svg", apple: "/icons/apple-touch-icon.png" },
    // The default status bar, so that nothing lies behind it.
    appleWebApp: { capable: true, title: appName, statusBarStyle: "default" },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const theme = await getUserTheme();
  const colors = themeColors[await getUserColorSet()];

  return {
    // Needed for the safe area insets.
    viewportFit: "cover",
    colorScheme: theme === "system" ? "light dark" : theme,
    themeColor:
      theme === "system"
        ? [
            { media: "(prefers-color-scheme: light)", color: colors.light },
            { media: "(prefers-color-scheme: dark)", color: colors.dark },
          ]
        : colors[theme],
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang={await getLocale()}
      data-theme={await getUserTheme()}
      data-color={await getUserColorSet()}
      className={fontClassName}
    >
      <body>
        <NextIntlClientProvider>
          {/* Also around the login, so that input survives an ended session. */}
          <ChangesProvider>
            <FocusProvider>
              <TasksProvider>
                <CalendarProvider>
                  <TrashProvider>
                    <AssistantProvider>{children}</AssistantProvider>
                  </TrashProvider>
                </CalendarProvider>
              </TasksProvider>
            </FocusProvider>
          </ChangesProvider>
          <PwaSetup />
          <ReloadAfterLogout />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
