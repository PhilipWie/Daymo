"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";

import { Button } from "./button";

type Props = { onKeep: () => void; onDiscard: () => void };

/** Asks in a dialog, in place of its buttons, whether to discard the input. */
export function DiscardQuestion({ onKeep, onDiscard }: Props) {
  const t = useTranslations("Tasks");
  const id = useId();
  const keepButton = useRef<HTMLButtonElement>(null);
  useEffect(() => keepButton.current?.focus(), []);

  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} role="alert" className="font-semibold">
        {t("discardQuestion")}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button ref={keepButton} variant="secondary" onClick={onKeep}>
          {t("keepEditing")}
        </Button>
        <Button variant="danger" onClick={onDiscard}>
          {t("discard")}
        </Button>
      </div>
    </div>
  );
}
