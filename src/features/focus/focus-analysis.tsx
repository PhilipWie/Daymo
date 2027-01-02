"use client";

// Where the focus time went: the numbers of one period, read again when a
// session of this page or of another device has changed them.
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { FailureMessage } from "@/components/ui/failure-message";
import { useRefresh } from "@/lib/changes/use-refresh";
import { today } from "@/lib/due-date";
import type { FocusStateView, ListedSessionView } from "@/lib/focus";
import { focusPeriods, type FocusPeriod, type FocusStatsView } from "@/lib/focus-stats";
import { formatPlainDate } from "@/lib/format";

import { loadStats } from "./api";
import { ByProject, PerDay, TimesOfDay } from "./focus-charts";
import type { useFocus } from "./focus-provider";
import { PeriodMenu } from "./period-menu";
import { SessionList } from "./session-list";
import { useDuration, useTaskFocus } from "./task-focus";

type Props = {
  /** As the server rendered the page. */
  initial: FocusStatsView;
  /** The session at that time. */
  rendered: FocusStateView["session"];
  state: FocusStateView;
  timeZone: string;
  act: ReturnType<typeof useFocus>["act"];
};

/** What the numbers follow from: a session that started, paused or ended, a removal or undo. */
const keyOf = (changes: number, session: FocusStateView["session"]) =>
  `${changes} ${session?.id} ${session?.status}`;

function useStats(initial: FocusStatsView, first: string, changed: string) {
  const asked = useSearchParams().get("period");
  const period = focusPeriods.find((each) => each === asked) ?? "this_week";
  const [held, setHeld] = useState({ given: initial, stats: initial });
  // The page was rendered again.
  if (held.given !== initial) setHeld({ given: initial, stats: initial });
  const [failure, setFailure] = useState<{ period: FocusPeriod; signedOut: boolean }>();
  /** Removed here. `after` is the last read before the server had done it. */
  const [removed, setRemoved] = useState<{ id: string; after?: number }[]>([]);
  const count = useRef(0);

  /** Resolves to whether the numbers arrived. */
  function load() {
    const seq = ++count.current;
    return loadStats(period).then((reply) => {
      // Another read has started since.
      if (seq !== count.current) return false;
      if ("status" in reply) {
        setFailure({ period, signedOut: reply.status === "signed_out" });
        return false;
      }
      setFailure(undefined);
      setHeld((current) => ({ ...current, stats: reply.stats }));
      // Asked after a removal, it is right about it, also if it was undone.
      setRemoved((all) => all.filter(({ after }) => after === undefined || seq <= after));
      return true;
    });
  }
  const read = useEffectEvent(load);
  // What the page was rendered with is not read again.
  const seen = useRef(`${initial.period} ${first}`);
  useEffect(() => {
    const key = `${period} ${changed}`;
    if (seen.current === key) return;
    seen.current = key;
    void read();
  }, [period, changed]);
  useRefresh(load);

  const { stats } = held;
  const others = (id: string) => (all: typeof removed) => all.filter((each) => each.id !== id);
  return {
    period,
    stats,
    list: stats.list.filter(({ id }) => !removed.some((each) => each.id === id)),
    failure: failure?.period === period ? failure : undefined,
    load,
    hide: (id: string) => setRemoved((all) => [...all, { id }]),
    /** The removal did not work. */
    unhide: (id: string) => setRemoved(others(id)),
    /** It did, and the next read knows. */
    gone: (id: string) => {
      const after = count.current;
      setRemoved((all) => [...others(id)(all), { id, after }]);
    },
  };
}

/** How this period differs from the one before, in whole minutes. */
function Comparison({ stats }: { stats: FocusStatsView }) {
  const t = useTranslations("Focus.compare");
  const locale = useLocale();
  const duration = useDuration();
  const { period, comparedTo, total, previous } = stats;
  const difference = Math.floor(total / 60) - Math.floor(previous / 60);
  const options: Intl.DateTimeFormatOptions =
    period === "this_week" ? { weekday: "long" } : { day: "numeric", month: "long" };
  const values = {
    date: formatPlainDate(comparedTo, { locale, options }),
    amount: duration(Math.abs(difference)),
  };
  const how = !previous ? "none" : difference > 0 ? "more" : difference < 0 ? "less" : "same";
  return <p className="text-sm text-muted">{t(`${period}.${how}`, values)}</p>;
}

export function FocusAnalysis({ initial, rendered, state, timeZone, act }: Props) {
  const t = useTranslations("Focus.stats");
  const duration = useDuration();
  const focus = useTaskFocus();
  // What the server has confirmed: a start, an end, and a removal or undo.
  const session = focus ? focus.confirmed : state.session;
  const { period, stats, list, failure, load, hide, unhide, gone } = useStats(
    initial,
    keyOf(0, rendered),
    keyOf(focus?.changes ?? 0, session),
  );
  const [retrying, setRetrying] = useState(false);
  /** The numbers are of another period than the title says. */
  const other = stats.period !== period;
  const loading = retrying || (other && !failure);
  // After a failure, the numbers of another period do not stand under this one.
  const shown = !(other && failure);
  const box = useRef<HTMLDivElement>(null);

  async function retry(button: HTMLElement) {
    setRetrying(true);
    const done = await load();
    setRetrying(false);
    // The button goes with the failure, so the focus goes to the title.
    if (done && document.activeElement === button) {
      box.current?.querySelector<HTMLElement>("[data-period]")?.focus();
    }
  }

  async function remove(removed: ListedSessionView, name: string) {
    hide(removed.id);
    const outcome = await act({ type: "remove", id: removed.id, version: removed.version }, name);
    if (outcome === "ok") gone(removed.id);
    else unhide(removed.id);
  }

  return (
    <div ref={box} className="flex flex-col gap-8" aria-busy={loading}>
      <div className="flex flex-col">
        <PeriodMenu period={period} />
        {shown && stats.sessions > 0 && (
          <>
            <p className="font-display text-2xl font-bold tabular-nums">
              {duration(Math.floor(stats.total / 60))}
            </p>
            {/* Its words name the period before, so only under the right title. */}
            {!other && <Comparison stats={stats} />}
          </>
        )}
        <p role="status" className="text-sm text-muted">
          {loading && t("loading")}
        </p>
      </div>
      {failure && (
        <div className="flex flex-col items-start gap-2">
          <FailureMessage failure={t("failed")} signedOut={failure.signedOut} />
          <Button
            variant="secondary"
            pending={retrying}
            onClick={(event) => void retry(event.currentTarget)}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {!shown ? null : stats.sessions === 0 ? (
        !other && <p className="text-muted">{t("empty")}</p>
      ) : (
        <>
          <div className="grid gap-8 md:grid-cols-2 md:gap-14">
            <PerDay days={stats.days} today={today(new Date(state.now), timeZone)} />
            <div className="flex min-w-0 flex-col gap-4">
              <ByProject projects={stats.projects} />
              <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
                {(
                  [
                    ["count", { count: stats.sessions }],
                    ["average", { time: duration(Math.floor(stats.average / 60)) }],
                    ["early", { count: stats.endedEarly }],
                  ] as const
                ).map(([key, values]) => (
                  <li key={key}>
                    {t.rich(key, {
                      ...values,
                      b: (chunks) => <strong className="font-semibold text-text">{chunks}</strong>,
                    })}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <TimesOfDay hours={stats.hours} />
        </>
      )}
      {shown && (
        <SessionList
          key={stats.period}
          sessions={list}
          timeZone={timeZone}
          onRemove={(removed, name) => void remove(removed, name)}
        />
      )}
    </div>
  );
}
