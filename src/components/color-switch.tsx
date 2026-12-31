import { useTranslations } from "next-intl";

import { ChoiceSetting } from "@/components/choice-setting";
import { colorSets, type ColorSet } from "@/lib/theme";
import { setColorSet } from "@/theme/actions";

export function ColorSwitch({ current }: { current: ColorSet }) {
  const t = useTranslations("ColorSwitch");

  return (
    <ChoiceSetting
      legend={t("label")}
      hint={t("hint")}
      name="color"
      current={current}
      options={colorSets.map((color) => ({ value: color, label: t(color), swatch: color }))}
      action={setColorSet}
    />
  );
}
