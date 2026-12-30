import { useLocale, useTranslations } from "next-intl";

import { setLocale } from "@/i18n/actions";
import { localeNames, locales } from "@/lib/locale";

export function LanguageSwitch() {
  const t = useTranslations("LanguageSwitch");
  const current = useLocale();

  return (
    <form action={setLocale}>
      <fieldset className="flex gap-2">
        <legend>{t("label")}</legend>
        {locales.map((locale) => (
          <button
            key={locale}
            type="submit"
            name="locale"
            value={locale}
            lang={locale}
            aria-pressed={locale === current}
            className="min-h-11 min-w-11 cursor-pointer px-2 aria-pressed:font-semibold aria-pressed:underline"
          >
            {localeNames[locale]}
          </button>
        ))}
      </fieldset>
    </form>
  );
}
