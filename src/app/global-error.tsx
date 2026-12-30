"use client";

// Replaces the root layout, so it has to set up the document and the messages itself.
import { NextIntlClientProvider } from "next-intl";
import { useSyncExternalStore } from "react";

import { ErrorView } from "@/components/error-view";
import { defaultLocale, parseLocaleCookie, type Locale } from "@/lib/locale";
import { defaultTimeZone } from "@/lib/time-zone";
import de from "@/messages/de.json";
import en from "@/messages/en.json";

import "./globals.css";

const messages = { de, en } satisfies Record<Locale, typeof de>;

// The cookie cannot change while this page is shown.
const subscribe = () => () => {};
const readLocale = () => parseLocaleCookie(document.cookie);

export default function GlobalError({ retry }: { retry: () => void }) {
  const locale = useSyncExternalStore(subscribe, readLocale, () => defaultLocale);

  return (
    <html lang={locale}>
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
