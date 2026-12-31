"use client";

// Replaces the root layout, so it has to set up the document and the messages itself.
import { NextIntlClientProvider } from "next-intl";
import { useSyncExternalStore } from "react";

import { ErrorView } from "@/components/error-view";
import { defaultLocale, parseLocaleCookie, type Locale } from "@/lib/locale";
import { defaultColorSet, defaultTheme, parseColorCookie, parseThemeCookie } from "@/lib/theme";
import { defaultTimeZone } from "@/lib/time-zone";
import de from "@/messages/de.json";
import en from "@/messages/en.json";

import { fontClassName } from "./fonts";
import "./globals.css";

const messages = { de, en } satisfies Record<Locale, typeof de>;

// The cookie cannot change while this page is shown.
const subscribe = () => () => {};
const readLocale = () => parseLocaleCookie(document.cookie);
const readTheme = () => parseThemeCookie(document.cookie);
const readColor = () => parseColorCookie(document.cookie);

export default function GlobalError({ retry }: { retry: () => void }) {
  const locale = useSyncExternalStore(subscribe, readLocale, () => defaultLocale);
  const theme = useSyncExternalStore(subscribe, readTheme, () => defaultTheme);

  const color = useSyncExternalStore(subscribe, readColor, () => defaultColorSet);

  return (
    <html lang={locale} data-theme={theme} data-color={color} className={fontClassName}>
      <body>
        <title>{messages[locale].Error.title}</title>
        <NextIntlClientProvider
          locale={locale}
          messages={messages[locale]}
          timeZone={defaultTimeZone}
        >
          <ErrorView retry={retry} />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
