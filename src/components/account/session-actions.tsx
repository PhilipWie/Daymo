"use client";

import { useTranslations } from "next-intl";
import { useActionState, useRef, useState, type FormEvent } from "react";

import { logoutOtherDevices } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Notification, type NotificationMessage } from "@/components/ui/notification";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { discardUnsaved, hasUnsaved } from "@/lib/changes/unsaved";

import { markLogout } from "./reload-after-logout";

/** `failed` after a logout that did not work. */
export function SessionActions({ failed = false }: { failed?: boolean }) {
  const t = useTranslations("Account");
  const offline = useTranslations("Offline");
  const [ended, endOthers, ending] = useActionState(logoutOtherDevices, 0);
  const [dismissed, setDismissed] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<NotificationMessage | null>(
    failed ? { id: 0, text: t("logoutFailed") } : null,
  );
  const form = useRef<HTMLFormElement>(null);
  const stay = useRef<HTMLButtonElement>(null);
  // The user has chosen to lose what is not saved.
  const anyway = useRef(false);

  function leave(event: FormEvent) {
    const confirmed = anyway.current;
    anyway.current = false;
    if (!navigator.onLine) {
      event.preventDefault();
      return setError({ id: Date.now(), text: offline("description") });
    }
    if (!confirmed && hasUnsaved()) {
      event.preventDefault();
      return setAsking(true);
    }
    const takeBack = confirmed ? discardUnsaved() : undefined;
    markLogout();
    setLeaving(true);
    // The user may stop the navigation, which the page does not hear of.
    setTimeout(() => {
      takeBack?.();
      setLeaving(false);
    }, SEND_TIMEOUT);
  }

  function leaveAnyway() {
    anyway.current = true;
    setAsking(false);
    form.current!.requestSubmit();
  }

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
        {/* No server action: the browser navigates, and loads a new document. */}
        <form ref={form} method="post" action="/logout" onSubmit={leave}>
          <Button type="submit" variant="secondary" pending={leaving}>
            {t("logout")}
          </Button>
        </form>
      </div>
      <p className="mt-2 text-sm text-muted">{t("logoutOthersHint")}</p>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={t("unsavedTitle")}
        initialFocus={stay}
      >
        <p>{t("unsaved")}</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={leaveAnyway}>
            {t("logoutAnyway")}
          </Button>
          <Button ref={stay} onClick={() => setAsking(false)}>
            {t("stay")}
          </Button>
        </div>
      </Dialog>
      <Notification tone="error" message={error} onDismiss={() => setError(null)} />
      <Notification
        message={ended !== dismissed ? { id: ended, text: t("loggedOutOthers") } : null}
        onDismiss={() => setDismissed(ended)}
      />
    </section>
  );
}
