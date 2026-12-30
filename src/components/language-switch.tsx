import { useLocale, useTranslations } from "next-intl";

import { ChoiceSetting } from "@/components/choice-setting";
import { setLocale } from "@/i18n/actions";
import { localeNames, locales } from "@/lib/locale";

export function LanguageSwitch() {
  const t = useTranslations("LanguageSwitch");
  const current = useLocale();

  return (
    <ChoiceSetting
      legend={t("label")}
      name="locale"
      current={current}
      options={locales.map((locale) => ({
        value: locale,
        label: localeNames[locale],
        lang: locale,
      }))}
      action={setLocale}
    />
  );
}
