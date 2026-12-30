"use client";

// The shared components for the browser tests. Only builds with `DAYMO_E2E_FIXTURES=1`
// contain this page, see `next.config.ts`.
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { Notification, type NotificationMessage } from "@/components/ui/notification";
import { TextField } from "@/components/ui/text-field";

const words = {
  title: "Components",
  open: "Open dialog",
  openFocused: "Open on the field",
  openGone: "Open and remove the button",
  dialog: "A dialog",
  name: "Name",
  hint: "A hint",
  error: "An error",
  notify: "Notify",
  saved: "Saved",
  load: "Load",
  break: "Break the page",
  submit: "Submit",
  pending: "Start",
  disabled: "Disabled",
  submitted: "Submitted",
};

export default function ComponentsFixture() {
  const [dialog, setDialog] = useState<"closed" | "open" | "focused" | "gone">("closed");
  const [message, setMessage] = useState<NotificationMessage | null>(null);
  const [loading, setLoading] = useState(false);
  const [broken, setBroken] = useState(false);
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  const count = useRef(0);
  const field = useRef<HTMLInputElement>(null);

  if (broken) throw new Error("Broken on purpose.");

  const notify = () => setMessage({ id: ++count.current, text: words.saved });

  return (
    <div className="flex flex-col items-start gap-4">
      <h1 className="text-2xl font-semibold">{words.title}</h1>
      <Button onClick={() => setDialog("open")}>{words.open}</Button>
      <Button variant="secondary" onClick={() => setDialog("focused")}>
        {words.openFocused}
      </Button>
      {dialog !== "gone" && (
        <Button variant="secondary" onClick={() => setDialog("gone")}>
          {words.openGone}
        </Button>
      )}
      <Button variant="secondary" onClick={notify}>
        {words.notify}
      </Button>
      <Button variant="quiet" onClick={() => setLoading(true)}>
        {words.load}
      </Button>
      <Button variant="danger" onClick={() => setBroken(true)}>
        {words.break}
      </Button>
      <form
        className="flex w-full flex-col items-start gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(submitted + 1);
        }}
      >
        <TextField label={words.name} hint={words.hint} error={words.error} />
        <Button type="submit" aria-disabled>
          {words.disabled}
        </Button>
        <p>
          {words.submitted} {submitted}
        </p>
      </form>
      <Button pending={pending} onClick={() => setPending(true)}>
        {words.pending}
      </Button>
      {loading && <LoadingState />}
      <Dialog
        open={dialog !== "closed"}
        onClose={() => setDialog("closed")}
        title={words.dialog}
        initialFocus={dialog === "focused" ? field : undefined}
      >
        <div className="flex flex-col items-start gap-4">
          <TextField ref={field} label={words.name} />
          <Button onClick={notify}>{words.notify}</Button>
        </div>
      </Dialog>
      <Notification message={message} onDismiss={() => setMessage(null)} duration={60_000} />
    </div>
  );
}
