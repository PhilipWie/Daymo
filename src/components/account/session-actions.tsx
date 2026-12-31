"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import { logout, logoutOtherDevices } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Notification } from "@/components/ui/notification";

export function SessionActions() {
  const t = useTranslations("Account");
  const [ended, endOthers, ending] = useActionState(logoutOtherDevices, 0);
  const [, leave, leaving] = useActionState(logout, undefined);
  const [dismissed, setDismissed] = useState(0);

  return (
    <section aria-labelledby="sessions-heading">
      <h2 id="sessions-heading" className="mb-2 font-display text-xl font-semibold">
        {t("sessions")}
      </h2>
      <div className="flex flex-wrap gap-2">
        <form action={endOthers}>
          <Button type="submit" variant="secondary" pending={ending}>
            {t("logoutOthers")}
          </Button>
        </form>
        <form action={leave}>
          <Button type="submit" variant="secondary" pending={leaving}>
            {t("logout")}
          </Button>
        </form>
      </div>
      <p className="mt-2 text-sm text-muted">{t("logoutOthersHint")}</p>
      <Notification
        message={ended !== dismissed ? { id: ended, text: t("loggedOutOthers") } : null}
        onDismiss={() => setDismissed(ended)}
      />
    </section>
  );
}
