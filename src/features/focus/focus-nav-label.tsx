"use client";

// The name of the focus page in the navigation, with the time left while a
// session is active. In the tab bar, below `md`, the time takes the place of the
// name, which screen readers still get.
import { Pause } from "lucide-react";
import { useTranslations } from "next-intl";

import { useFocus } from "./focus-provider";
import { clockText, type FocusSnapshot } from "./state";
import { useRemaining } from "./use-remaining";

export function FocusNavLabel({ initial }: { initial: FocusSnapshot }) {
  const t = useTranslations("Focus");
  const shell = useTranslations("Shell");
  const { snapshot, offset } = useFocus(initial);
  const session = snapshot?.state.session;
  const remaining = useRemaining(session, offset, snapshot?.state.now ?? "");
  if (!session) return shell("focus");
  const paused = session.status === "paused";

  return (
    <span className="flex items-center justify-between gap-2">
      <span className="max-md:sr-only">{shell("focus")}</span>
      <span className="flex items-center gap-1 tabular-nums">
        {paused && <Pause aria-hidden="true" className="size-3.5" />}
        <span aria-hidden="true">{clockText(remaining)}</span>
        {/* Whole minutes, so that the name of the link does not change every second. */}
        <span className="sr-only">
          {" "}
          {t(paused ? "leftPaused" : "left", { count: Math.floor(remaining / 60) })}
        </span>
      </span>
    </span>
  );
}
