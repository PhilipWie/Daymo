"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { settingClass } from "@/components/ui/card";
import { Select, type SelectOption } from "@/components/ui/select";
import { useAnnouncement } from "@/components/ui/use-announcement";
import { isImportantTimeZone, parseTimeZone, readableTimeZone } from "@/lib/time-zone";

type State = { attempt: number; saved?: boolean };

type TimeZoneSettingProps = {
  current: string;
  /** The zones to choose from, in order, named on the server with their offsets. */
  options: SelectOption[];
  /** A server action. */
  action: (state: State, formData: FormData) => Promise<State>;
};

const never = () => () => {};
const browserZone = () => parseTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);

/** Chooses the time zone from a short list and saves it with a button. Needs JavaScript. */
export function TimeZoneSetting({ current, options, action }: TimeZoneSettingProps) {
  const t = useTranslations("TimeZone");
  const id = useId();
  const save = useRef<HTMLButtonElement>(null);
  const [state, submit, pending] = useActionState(action, { attempt: 0 });
  const announcement = useAnnouncement(state.saved ? t("saved") : "", state.attempt);
  // Unknown on the server.
  const zone = useSyncExternalStore(never, browserZone, () => null);
  const suggestion = zone === current ? null : zone;
  // Its button goes away once the zone is saved, and would take the focus along.
  const used = useRef(false);
  useEffect(() => {
    if (!suggestion && used.current) save.current?.focus();
    used.current = false;
  }, [suggestion]);

  const name = (zone: string) =>
    isImportantTimeZone(zone) ? t(`city.${zone}`) : readableTimeZone(zone);

  return (
    <div>
      <form action={submit} className={settingClass}>
        <div className="min-w-0 flex-[1_1_10rem]">
          <span id={`${id}-label`} className="font-medium">
            {t("label")}
          </span>
          <p id={`${id}-hint`} className="text-sm text-muted">
            {t("hint")}
          </p>
        </div>
        <div className="flex max-w-full min-w-0 flex-wrap gap-2">
          {/* Anew after saving, so that it shows what is stored. */}
          <ZoneChoice
            key={current}
            current={current}
            options={options}
            labelledBy={`${id}-label`}
            describedBy={`${id}-hint`}
          />
          <Button ref={save} type="submit" variant="secondary" pending={pending}>
            {t("save")}
          </Button>
        </div>
        {state.saved === false && !pending && (
          <p role="alert" className="basis-full text-danger-ink">
            {t("rejected")}
          </p>
        )}
      </form>
      {suggestion && (
        <form action={submit} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 pb-2.5">
          <input type="hidden" name="timeZone" value={suggestion} />
          <p className="text-sm">{t("suggestion", { zone: name(suggestion) })}</p>
          <Button
            type="submit"
            variant="quiet"
            className="px-2!"
            aria-disabled={pending}
            onClick={() => {
              used.current = true;
            }}
          >
            {t("useSuggestion", { zone: name(suggestion) })}
          </Button>
        </form>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

/** Holds what is chosen until it is saved. */
function ZoneChoice({
  current,
  ...props
}: {
  current: string;
  options: SelectOption[];
  labelledBy: string;
  describedBy: string;
}) {
  const [zone, setZone] = useState(current);
  return (
    <Select
      name="timeZone"
      value={zone}
      onChange={setZone}
      className="max-w-full flex-1 basis-56"
      {...props}
    />
  );
}
