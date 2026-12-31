import { Check } from "lucide-react";
import { useId } from "react";

import { buttonClass } from "@/components/ui/button-class";
import { settingClass } from "@/components/ui/card";
import type { ColorSet } from "@/lib/theme";

type Option = {
  value: string;
  label: string;
  lang?: string;
  /** A dot in the accent of this colour set. Decoration: the label names the option. */
  swatch?: ColorSet;
};

type ChoiceSettingProps = {
  legend: string;
  hint?: string;
  name: string;
  current: string;
  options: readonly Option[];
  /** A server action. Each button submits the form with its value. */
  action: (formData: FormData) => Promise<void>;
};

/** A setting with a few options, saved as soon as one is chosen. Works without JavaScript. */
export function ChoiceSetting({
  legend,
  hint,
  name,
  current,
  options,
  action,
}: ChoiceSettingProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;

  return (
    <form action={action}>
      {/* Not a `fieldset`, whose legend cannot stand beside the buttons. */}
      <div role="group" aria-labelledby={id} aria-describedby={hintId} className={settingClass}>
        <div className="min-w-0 flex-[1_1_10rem]">
          <p id={id} className="font-medium">
            {legend}
          </p>
          {hint && (
            <p id={hintId} className="text-sm text-muted">
              {hint}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <button
              key={option.value}
              type="submit"
              name={name}
              value={option.value}
              lang={option.lang}
              aria-pressed={option.value === current}
              className={`${buttonClass("secondary")} font-semibold! aria-pressed:bg-selected aria-pressed:text-on-selected`}
            >
              {option.value === current && <Check aria-hidden="true" className="size-4" />}
              {option.swatch && (
                <span
                  aria-hidden="true"
                  data-color={option.swatch}
                  className="size-4 shrink-0 rounded-full border-2 border-surface bg-accent"
                />
              )}
              {option.label}
            </button>
          ))}
        </div>
      </div>
    </form>
  );
}
