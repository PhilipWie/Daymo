"use client";

// The planned lengths, in the settings.
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { useChanges } from "@/components/changes/changes-provider";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/card";
import { TextField } from "@/components/ui/text-field";
import { focusKinds, maxFocusMinutes, type FocusKind, type FocusLengths } from "@/lib/focus";

import { useFocus } from "./focus-provider";
import { lengthOf, type FocusSnapshot } from "./state";

export function LengthSettings({ initial }: { initial: FocusSnapshot }) {
  const t = useTranslations("Focus");
  const { snapshot = initial, act } = useFocus(initial);
  const { inform } = useChanges();
  const { lengths } = snapshot.state;
  const [draft, setDraft] = useState<Partial<Record<FocusKind, string>>>({});
  const [checked, setChecked] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const typed = (kind: FocusKind) => draft[kind] ?? String(lengths[lengthOf[kind]]);
  const usable = (kind: FocusKind) => {
    const value = Number(typed(kind));
    return Number.isInteger(value) && value >= 1 && value <= maxFocusMinutes[kind];
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    // At once, so that the field has its error when it gets the focus.
    flushSync(() => setChecked(true));
    const wrong = focusKinds.find((kind) => !usable(kind));
    if (wrong) {
      form.current?.querySelector<HTMLInputElement>(`[name="${wrong}"]`)?.focus();
      return;
    }
    // Only what was typed, so that a change of another device stays. Not compared
    // with what is shown, which may still be on its way to the server.
    const changed: Partial<FocusLengths> = Object.fromEntries(
      focusKinds
        .filter((kind) => draft[kind] !== undefined)
        .map((kind) => [lengthOf[kind], Number(typed(kind))]),
    );
    const sent = draft;
    if (Object.keys(changed).length === 0) inform(t("lengths.saved"));
    else if ((await act({ type: "lengths", lengths: changed })) !== "ok") return;
    // What was typed meanwhile stays.
    setDraft((current) => (current === sent ? {} : current));
    setChecked(false);
  }

  return (
    <Section title={t("lengths.settings")}>
      <form ref={form} noValidate onSubmit={submit} className="flex flex-col gap-3 px-3.5 py-2.5">
        {focusKinds.map((kind) => (
          <TextField
            key={kind}
            name={kind}
            type="number"
            inputMode="numeric"
            min={1}
            max={maxFocusMinutes[kind]}
            label={t(`lengths.${kind}`)}
            value={typed(kind)}
            error={
              checked && !usable(kind)
                ? t("minutesError", { max: maxFocusMinutes[kind] })
                : undefined
            }
            onChange={(event) => setDraft({ ...draft, [kind]: event.target.value })}
          />
        ))}
        <Button type="submit" variant="secondary" className="self-start">
          {t("lengths.save")}
        </Button>
      </form>
    </Section>
  );
}
