"use client";

// The month, which opens a menu, and a button for a new entry. From `md` up also
// the steps to before and after, and the button of the list of what is not
// planned. Steps and views are links, so that back works.
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { formatPlainDate, type PlainDate } from "@/lib/format";

import { calendarAddress, stepDate, viewDays, type CalendarAddress } from "./address";
import { CalendarMenu } from "./calendar-menu";
import { CalendarLink } from "./navigation";
import type { CalendarView } from "./types";
import { ZoomKeys } from "./zoom-controls";

/** Who steps on within this only hears where it ends. */
const ANNOUNCE_AFTER = 500;

const stepClass =
  "flex size-11 shrink-0 items-center justify-center rounded-control text-text-strong hover:bg-surface-hover";

type Props = {
  address: CalendarAddress;
  /** The days are not there yet, and are being read. */
  loading: boolean;
  today: PlainDate;
  onNew: () => void;
  /** How many tasks are not planned. Without it, there is no such list. */
  unplanned?: number;
  /** Opens the sheet of a phone. */
  onUnplanned: () => void;
  /** The list beside the grid, from `md` up. */
  list: { id: string; buttonId: string; open: boolean; onToggle: () => void };
};

export function CalendarHeader(props: Props) {
  const { address, loading, today, onNew, unplanned, onUnplanned, list } = props;
  const t = useTranslations("Calendar");
  const planning = useTranslations("Planning");
  const locale = useLocale();
  const { view, date } = address;
  const buttonId = useId();
  const menuId = useId();
  // Open on one address only, so that going elsewhere closes it.
  const here = calendarAddress(address);
  const [openAt, setOpenAt] = useState<string>();
  if (openAt !== undefined && openAt !== here) setOpenAt(undefined);
  const open = openAt === here;
  // A key that leads elsewhere closes the menu too, and its entries had the focus.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) {
      document.getElementById(buttonId)?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open, buttonId]);
  // Says the days after a step, once the stepping has stopped.
  const [said, setSaid] = useState({ here, text: "" });
  const announce = useEffectEvent(() => {
    // Without a view, the width says which one is seen.
    const narrow = window.matchMedia?.("(min-width: 48rem)").matches === false;
    setSaid({ here, text: title(view ?? (narrow ? "day" : "week")) });
  });
  const first = useRef(here);
  useEffect(() => {
    if (loading || first.current === here) return;
    first.current = "";
    const timer = setTimeout(announce, ANNOUNCE_AFTER);
    return () => clearTimeout(timer);
  }, [here, loading]);
  // Only another year than this one is said.
  const month = formatPlainDate(date, {
    locale,
    options: { month: "long", year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" },
  });

  /** The days that a wide screen shows. */
  function title(shown: CalendarView) {
    const format = (day: PlainDate, options: Intl.DateTimeFormatOptions) =>
      formatPlainDate(day, { locale, options });
    if (shown === "month") return format(date, { month: "long", year: "numeric" });
    const days = viewDays(shown, date);
    // Only another year than this one is said.
    const year = days.at(-1)!.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric";
    if (shown === "day") {
      return format(date, { weekday: "short", day: "numeric", month: "long", year });
    }
    const short = { day: "numeric", month: "short" } as const;
    return `${format(days[0]!, short)} – ${format(days.at(-1)!, { ...short, year })}`;
  }

  /** The step of a wide screen, which shows the week without a view. */
  function step(direction: -1 | 1) {
    const by = view ?? "week";
    const Icon = direction < 0 ? ChevronLeft : ChevronRight;
    return (
      <CalendarLink
        href={calendarAddress({ view, date: stepDate(by, date, direction) })}
        aria-label={t(`${direction < 0 ? "previous" : "next"}.${by}`)}
        className={stepClass}
      >
        <Icon aria-hidden="true" className="size-5" />
      </CalendarLink>
    );
  }

  return (
    <>
      <PageHeader
        headerClassName="max-md:mb-4 md:mb-4"
        beside={
          <div className="flex shrink-0 max-md:hidden">
            {step(-1)}
            {step(1)}
          </div>
        }
        actions={
          <>
            {unplanned !== undefined && (
              <button
                id={list.buttonId}
                type="button"
                aria-expanded={list.open}
                aria-controls={list.id}
                onClick={list.onToggle}
                className="min-h-11 shrink-0 cursor-pointer rounded-control px-3 text-[0.9375rem] font-semibold text-muted hover:bg-surface-hover aria-expanded:bg-control-soft aria-expanded:text-text-strong max-md:hidden"
              >
                {planning("unplanned.toggle", { count: unplanned })}
                <span className="sr-only">, {planning("unplanned.toggleHint")}</span>
              </button>
            )}
            <Button data-new-event onClick={onNew} className="size-12 shrink-0 rounded-card! px-0!">
              <Plus aria-hidden="true" className="size-5" />
              <span className="sr-only">{t("newEntry")}</span>
            </Button>
          </>
        }
        popup={
          <CalendarMenu
            id={menuId}
            buttonId={buttonId}
            open={open}
            onClose={() => setOpenAt(undefined)}
            view={view}
            date={date}
            unplanned={unplanned}
            onUnplanned={onUnplanned}
          />
        }
      >
        <button
          id={buttonId}
          type="button"
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpenAt(open ? undefined : here)}
          // Above what closes the menu, so that it can close it too.
          className={`inline-flex min-h-12 max-md:-ml-1 max-w-full cursor-pointer items-center gap-2 rounded-control px-1 text-left ${open ? "relative z-50" : ""}`}
        >
          <span className="min-w-0 break-words">{month}</span>
          <ChevronDown aria-hidden="true" className="size-5 shrink-0" />
        </button>{" "}
        {view !== "month" && (
          <span className="sr-only max-md:hidden">{title(view ?? "week")}</span>
        )}
      </PageHeader>
      <div className="relative">
        {/* In the gap above, so that nothing moves. Always there, to be announced. */}
        <p role="status" className="absolute bottom-full left-0 text-xs leading-4 text-muted">
          {loading ? (
            t("stepping")
          ) : (
            <span className="sr-only">{said.here === here && said.text}</span>
          )}
        </p>
        {view !== "month" && <ZoomKeys />}
      </div>
    </>
  );
}
