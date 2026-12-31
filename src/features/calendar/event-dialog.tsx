"use client";

// An event to read. Editing replaces this with #65.
import { useLocale, useTranslations } from "next-intl";

import { useHoldErrors } from "@/components/changes/changes-provider";
import { Dialog } from "@/components/ui/dialog";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { eventTimeText } from "@/lib/event-time";

import type { EventView } from "./types";

type Props = {
  /** None while closed. */
  event: EventView | undefined;
  timeZone: string;
  onClose: () => void;
};

export function EventDialog({ event, timeZone, onClose }: Props) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  useHoldErrors(!!event);
  useBackCloses(!!event, onClose);

  return (
    <Dialog open={!!event} onClose={onClose} title={event?.title ?? ""}>
      {event && (
        <div className="flex flex-col gap-3">
          <p>
            {eventTimeText(
              event.allDay
                ? event
                : {
                    allDay: false,
                    startsAt: new Date(event.startsAt),
                    endsAt: new Date(event.endsAt),
                  },
              { locale, timeZone },
            )}
          </p>
          {!event.allDay && event.timezone !== timeZone && (
            <p className="text-muted">{t("zone", { zone: event.timezone })}</p>
          )}
          {event.notes && (
            <div>
              <h3 className="font-semibold">{t("notes")}</h3>
              <p className="max-h-60 overflow-y-auto break-words whitespace-pre-wrap">
                {event.notes}
              </p>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
