"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import { logoutOtherDevices } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Notification } from "@/components/ui/notification";

import { markLogout } from "./reload-after-logout";

export function SessionActions() {
  const t = useTranslations("Account");
  const [ended, endOthers, ending] = useActionState(logoutOtherDevices, 0);
  const [leaving, setLeaving] = useState(false);
  const [dismissed, setDismissed] = useState(0);

  function leave() {
    setLeaving(true);
    markLogout();
    // A warning about changes on their way may keep the page, and then the button
    // must work again. Added now, this hears the event after those warnings.
    window.addEventListener(
      "beforeunload",
      (event) => {
        if (event.defaultPrevented) setTimeout(() => setLeaving(false));
      },
      { once: true },
    );
  }

  return (
    <section aria-labelledby="sessions-heading">
      <h2 id="sessions-heading" className="mb-2 font-semibold">
        {t("sessions")}
      </h2>
      <div className="flex flex-wrap gap-2">
        <form action={endOthers}>
          <Button type="submit" variant="secondary" pending={ending}>
            {t("logoutOthers")}
          </Button>
        </form>
        {/* No server action: the browser navigates, and loads a new document. */}
        <form method="post" action="/logout" onSubmit={leave}>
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
