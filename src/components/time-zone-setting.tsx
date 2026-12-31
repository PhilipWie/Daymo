"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { useAnnouncement } from "@/components/ui/use-announcement";
import { parseTimeZone } from "@/lib/time-zone";

type State = { attempt: number; saved?: boolean };

type TimeZoneSettingProps = {
  current: string;
  /** All zones to choose from, in order. */
  zones: string[];
  /** A server action. */
  action: (state: State, formData: FormData) => Promise<State>;
};

// The first part of a zone name that has a translation.
const regions = [
  "Africa",
  "America",
  "Antarctica",
  "Arctic",
  "Asia",
  "Atlantic",
  "Australia",
  "Europe",
  "Indian",
  "Pacific",
] as const;

const readable = (zone: string) => zone.replaceAll("_", " ");
const never = () => () => {};
const browserZone = () => parseTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);

/** Chooses the time zone from a native list, grouped by region. Works without JavaScript. */
export function TimeZoneSetting({ current, zones, action }: TimeZoneSettingProps) {
  const t = useTranslations("TimeZone");
  const id = useId();
  const [state, submit, pending] = useActionState(action, { attempt: 0 });
  const announcement = useAnnouncement(state.saved ? t("saved") : "", state.attempt);
  // Unknown on the server.
  const suggestion = useSyncExternalStore(never, browserZone, () => null);

  const groups = [...regions, undefined].map((region) => ({
    region,
    zones: zones.filter((zone) => {
      const first = regions.find((name) => zone.startsWith(`${name}/`));
      return first === region;
    }),
  }));

  return (
    <div>
      <form action={submit}>
        <label htmlFor={id} className="mb-2 block font-display text-xl font-semibold">
          {t("label")}
        </label>
        <div className="flex flex-wrap gap-2">
          <select
            id={id}
            // Anew after saving, because React resets the form to its first values.
            key={current}
            name="timeZone"
            defaultValue={current}
            aria-describedby={`${id}-hint`}
            className="min-h-11 max-w-full min-w-0 flex-1 rounded-control border border-input bg-surface px-3"
          >
            {groups.map(({ region, zones: inRegion }) => (
              <optgroup key={region ?? "other"} label={t(`region.${region ?? "Other"}`)}>
                {inRegion.map((zone) => (
                  <option key={zone} value={zone}>
                    {readable(zone)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <Button type="submit" variant="secondary" pending={pending}>
            {t("save")}
          </Button>
        </div>
        {state.saved === false && !pending && (
          <p role="alert" className="mt-2 text-danger-ink">
            {t("rejected")}
          </p>
        )}
        <p id={`${id}-hint`} className="mt-2 text-sm text-muted">
          {t("hint")}
        </p>
      </form>
      {suggestion && suggestion !== current && (
        <form action={submit} className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <input type="hidden" name="timeZone" value={suggestion} />
          <p className="text-sm">{t("suggestion", { zone: readable(suggestion) })}</p>
          <Button type="submit" variant="quiet" className="px-2!" aria-disabled={pending}>
            {t("useSuggestion", { zone: readable(suggestion) })}
          </Button>
        </form>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
