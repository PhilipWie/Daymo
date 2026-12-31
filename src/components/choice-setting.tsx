import { Check } from "lucide-react";

import { buttonClass } from "@/components/ui/button-class";

type Option = { value: string; label: string; lang?: string };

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
  return (
    <form action={action}>
      <fieldset>
        <legend className="mb-2 font-display text-xl font-semibold">{legend}</legend>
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
              {option.label}
            </button>
          ))}
        </div>
        {hint && <p className="mt-2 text-sm text-muted">{hint}</p>}
      </fieldset>
    </form>
  );
}
