"use client";

// The focus page.
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { buttonClass } from "@/components/ui/button-class";
import { Section, settingClass } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { focusKinds } from "@/lib/focus";

import { StartForm, Timer, type Draft } from "./focus-panel";
import { useFocus } from "./focus-provider";
import { SessionList } from "./session-list";
import { lengthOf, type FocusSnapshot } from "./state";
import { useRemaining } from "./use-remaining";

export function FocusView({ initial }: { initial: FocusSnapshot }) {
  const t = useTranslations("Focus");
  const { snapshot = initial, offset, start, act, declined, decline } = useFocus(initial);
  const { state, day = [], timeZone } = snapshot;
  const { session } = state;
  const remaining = useRemaining(session, offset, state.now);
  // Kept here, so that a start that fails leaves the choice as it was.
  const [draft, setDraft] = useState<Draft>({});
  const last = state.lastTask;
  const proposal = last && last.id === declined ? { ...state, lastTask: null } : state;
  function onDraft(next: Draft) {
    const removed = next.task === null && draft.task !== null;
    if (removed && last && (draft.task === undefined || draft.task?.id === last.id)) {
      decline(last.id);
    }
    setDraft(next);
  }

  // After a start or an end the buttons are others. The focus goes to the main
  // one, if this page moved there and the focus was not taken elsewhere.
  const panel = useRef<HTMLDivElement>(null);
  const acted = useRef(false);
  /** The actions without an answer, as one can follow another. */
  const open = useRef(0);
  const active = !!session;
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    if (!acted.current) return;
    const at = document.activeElement;
    if (at && at !== document.body && at.tagName !== "MAIN" && !panel.current?.contains(at)) return;
    panel.current?.querySelector<HTMLElement>("[data-primary]")?.focus();
  }, [active]);
  // An action moves the focus only while it is on its way, a failed one back.
  // After that, as when the time runs out, the focus stays. This runs after the
  // effect above, also for the answer that is rendered with it.
  useEffect(() => {
    if (open.current === 0) acted.current = false;
  }, [settled]);
  function onAct(outcome: Promise<unknown>) {
    acted.current = true;
    open.current++;
    void outcome.finally(() => {
      open.current--;
      setSettled((count) => count + 1);
    });
  }

  return (
    <div className="flex flex-col gap-8">
      <div ref={panel}>
        {session ? (
          <Timer
            session={session}
            state={state}
            remaining={remaining}
            act={act}
            onAct={onAct}
          />
        ) : (
          <StartForm
            state={proposal}
            draft={draft}
            onDraft={onDraft}
            start={start}
            onAct={onAct}
          />
        )}
      </div>
      <div className="grid gap-8 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] md:items-start md:gap-6">
        <SessionList sessions={day} timeZone={timeZone} act={act} />
        <Section title={t("lengths.title")}>
          {focusKinds.map((kind) => (
            <div key={kind} className={settingClass}>
              <span>{t(`kind.${kind}`)}</span>
              <Pill>{t("duration", { count: state.lengths[lengthOf[kind]] })}</Pill>
            </div>
          ))}
          <div className="px-3.5 py-2.5">
            <Link href="/settings" className={buttonClass("soft")}>
              {t("lengths.change")}
            </Link>
          </div>
        </Section>
      </div>
    </div>
  );
}
