"use client";

// The focus page.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { useChanges } from "@/components/changes/changes-provider";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import type { FocusStatsView } from "@/lib/focus-stats";

import { StartForm, taskOfStart, Timer, type Draft } from "./focus-panel";
import { FocusAnalysis } from "./focus-analysis";
import { useFocus } from "./focus-provider";
import { enterBrowserFullScreen, FullScreen } from "./full-screen";
import type { FocusSnapshot } from "./state";
import { useRemaining } from "./use-remaining";

export function FocusView({
  initial,
  stats,
}: {
  initial: FocusSnapshot;
  stats: FocusStatsView;
}) {
  const t = useTranslations("Focus");
  const {
    snapshot = initial,
    offset,
    ending,
    start,
    act,
    declined,
    decline,
  } = useFocus(initial);
  const { state, timeZone } = snapshot;
  const { report } = useChanges();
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

  // The timer over the whole window. It stays when the session ends.
  const [full, setFull] = useState<{ request: Promise<boolean> | null }>();
  /** The session whose cancel question is open there. */
  const [asking, setAsking] = useState<string>();
  const cancelling = !!session && asking === session.id;
  /** Closes what is on top. */
  function leave() {
    if (cancelling) setAsking(undefined);
    else setFull(undefined);
  }
  useBackCloses(!!full, leave);
  function openFullScreen() {
    if (full) return;
    setAsking(undefined);
    // Asked now, as the browser only allows it within the click.
    setFull({ request: enterBrowserFullScreen() });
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
    // The full screen view looks after its own focus.
    if (!acted.current || document.querySelector("dialog[open]")) return;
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

  /** The suggested session, with the task that the start form would take. */
  async function startNext() {
    const kind = state.suggested;
    const task = (draft.task === undefined ? proposal.lastTask : draft.task) ?? undefined;
    const sent = start({
      kind,
      ...taskOfStart(kind, task, draft.task === undefined, () =>
        report(t("task.gone"), undefined, "focus"),
      ),
    });
    onAct(sent);
    if ((await sent) === "ok") setDraft({});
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
            onFullScreen={openFullScreen}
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
      {full && (
        <FullScreen
          request={full.request}
          state={state}
          remaining={remaining}
          act={act}
          onAct={onAct}
          onStartNext={() => void startNext()}
          ending={ending}
          asking={cancelling}
          onAsk={(ask) => setAsking(ask ? session?.id : undefined)}
          onClose={() => setFull(undefined)}
          onEscape={leave}
          returnFocus={() => [
            panel.current?.querySelector("[data-full-screen]") ?? null,
            panel.current?.querySelector("[data-primary]") ?? null,
          ]}
        />
      )}
      <FocusAnalysis
        initial={stats}
        rendered={initial.state.session}
        state={state}
        timeZone={timeZone}
        act={act}
      />
    </div>
  );
}
