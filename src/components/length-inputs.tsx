"use client";

// The length of a time block: a number of minutes, quick choices, and when it
// ends.
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { today } from "@/lib/due-date";
import { formatPlainDate, formatTime } from "@/lib/format";

const quickMinutes = [15, 30, 45, 60, 90];

type Props = {
  /** As typed. */
  value: string;
  error?: string;
  readOnly: boolean;
  onChange: (minutes: string) => void;
  /** Of the block, or null while the input cannot be sent. */
  times: { startsAt: string; endsAt: string } | null;
  timeZone: string;
};

export function LengthInputs({ value, error, readOnly, onChange, times, timeZone }: Props) {
  const t = useTranslations("Planning");
  const locale = useLocale();
  const settings = { locale, timeZone };
  const end = times && new Date(times.endsAt);
  const sameDay = end && today(end, timeZone) === today(new Date(times.startsAt), timeZone);

  return (
    <div className="flex flex-col gap-2">
      <TextField
        type="number"
        inputMode="numeric"
        min={1}
        max={1440}
        name="minutes"
        value={value}
        error={error}
        readOnly={readOnly}
        label={t("minutes")}
        onChange={(event) => onChange(event.target.value)}
      />
      <div role="group" aria-label={t("quick")} className="flex flex-wrap gap-2">
        {quickMinutes.map((minutes) => (
          <Button
            key={minutes}
            variant={Number(value) === minutes ? "primary" : "secondary"}
            aria-pressed={Number(value) === minutes}
            aria-disabled={readOnly}
            onClick={() => onChange(String(minutes))}
          >
            {t("quickOption", { count: minutes })}
          </Button>
        ))}
      </div>
      <p role="status" className="text-sm text-muted">
        {end &&
          (sameDay
            ? t("ends", { time: formatTime(end, settings) })
            : t("endsOn", {
                date: formatPlainDate(today(end, timeZone), { locale }),
                time: formatTime(end, settings),
              }))}
      </p>
    </div>
  );
}
