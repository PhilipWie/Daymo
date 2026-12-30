// Types message keys and the locale, so that a wrong key fails the type check.
import type { Locale } from "@/lib/locale";
import type messages from "@/messages/de.json";

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
