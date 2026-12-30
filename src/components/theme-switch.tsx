import { useTranslations } from "next-intl";

import { ChoiceSetting } from "@/components/choice-setting";
import { themes, type Theme } from "@/lib/theme";
import { setTheme } from "@/theme/actions";

export function ThemeSwitch({ current }: { current: Theme }) {
  const t = useTranslations("ThemeSwitch");

  return (
    <ChoiceSetting
      legend={t("label")}
      hint={t("hint")}
      name="theme"
      current={current}
      options={themes.map((theme) => ({ value: theme, label: t(theme) }))}
      action={setTheme}
    />
  );
}
