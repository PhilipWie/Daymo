"use client";

// The filters and the sorting of the search. The most used ones are always
// there, the others open on demand, and every active one can be taken away.
import { ChevronDown, ChevronUp, SlidersHorizontal, Square, SquareCheck, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { Meta } from "@/features/tasks/types";
import { formatNumber, formatPlainDate } from "@/lib/format";
import {
  defaultOrder,
  dueFilters,
  inbox,
  isReversed,
  searchSorts,
  searchStatuses,
  sortOrders,
  type TaskSearch,
} from "@/lib/task-search";
import { dueDateSchema } from "@/lib/task-input";
import { taskPriorities } from "@/lib/task-values";

type Props = {
  search: TaskSearch;
  meta: Meta;
  /** A choice of the user, which gets its own entry in the history. */
  onStep: (values: Partial<TaskSearch>, mode?: "push" | "replace") => void;
};

const fieldClass = "min-h-11 w-full rounded-md border border-control bg-background px-3";

function Select<T extends string>(props: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {props.label}
      </label>
      <select
        id={id}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value as T)}
        className={fieldClass}
      >
        {props.options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

function Checks(props: {
  legend: string;
  hint?: string;
  options: readonly (readonly [string, string])[];
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
}) {
  if (props.options.length === 0) return null;
  return (
    <fieldset>
      <legend className="font-medium">{props.legend}</legend>
      {props.hint && <p className="text-sm text-muted">{props.hint}</p>}
      <div className="mt-1 flex max-h-56 flex-wrap gap-2 overflow-y-auto p-1">
        {props.options.map(([value, text]) => (
          // The whole label is the target. The mark does not rely on colour.
          <label
            key={value}
            className="relative flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-md border border-control bg-background px-3 has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring"
          >
            <input
              type="checkbox"
              checked={props.chosen.includes(value)}
              onChange={(event) =>
                props.onChange(
                  event.target.checked
                    ? [...props.chosen, value]
                    : props.chosen.filter((other) => other !== value),
                )
              }
              className="peer sr-only"
            />
            <Square aria-hidden="true" className="size-4 shrink-0 text-muted peer-checked:hidden" />
            <SquareCheck aria-hidden="true" className="hidden size-4 shrink-0 peer-checked:block" />
            <span className="min-w-0 break-words">{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** After the last key of a date, before it counts. */
const DATE_PAUSE = 800;

/** Years before this are one that is still being typed, such as 0202. */
const usable = (value: string) => value >= "1000" && dueDateSchema.safeParse(value).success;

/**
 * A date of the range. The field shows what the user typed and is never written
 * over while they are at it: it takes another value only if the search gets one
 * from elsewhere. It counts after a pause, on Enter and on leaving the field.
 */
function DateFilter(props: {
  label: string;
  value: string;
  invalid: boolean;
  describedBy?: string;
  /** What was typed is no date that the search can use. */
  onUnused: (unused: boolean) => void;
  /** `mode` is `push` for the first change of a visit to the field. */
  onChange: (value: string, mode: "push" | "replace") => void;
}) {
  const id = useId();
  const [field, setField] = useState({ text: props.value, of: props.value });
  // Changed from outside, such as by going back.
  if (props.value !== field.of) setField({ text: props.value, of: props.value });
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(null);
  const changedHere = useRef(false);

  function cancel() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }

  function settle() {
    cancel();
    if (!input.current) return;
    const { value, validity } = input.current;
    const unchanged = value === props.value && !validity.badInput;
    const next = unchanged || usable(value) ? value : "";
    props.onUnused(!unchanged && (validity.badInput || (!!value && !next)));
    if (next === props.value) return;
    setField({ text: value, of: next });
    props.onChange(next, changedHere.current ? "replace" : "push");
    changedHere.current = true;
  }

  // The timer calls what `settle` is by then.
  const latest = useRef(settle);
  useEffect(() => {
    latest.current = settle;
  });
  useEffect(() => cancel, []);
  function later() {
    cancel();
    timer.current = setTimeout(() => latest.current(), DATE_PAUSE);
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {props.label}
      </label>
      <input
        ref={input}
        id={id}
        type="date"
        max="9999-12-31"
        value={field.text}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        onFocus={() => {
          changedHere.current = false;
        }}
        onChange={(event) => {
          setField({ text: event.target.value, of: props.value });
          later();
        }}
        // Part of a date gives no change event.
        onKeyUp={(event) => {
          if (!["Tab", "Shift", "Enter", "Escape"].includes(event.key)) later();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          settle();
        }}
        onBlur={settle}
        className={`${fieldClass} aria-invalid:border-danger`}
      />
    </div>
  );
}

export function SearchFilters({
  search,
  meta,
  onStep,
  revision,
}: Props & {
  /** Counts up when the date fields are to show the search again, whatever is typed. */
  revision: number;
}) {
  const t = useTranslations("Search");
  const tasks = useTranslations("Tasks");
  const locale = useLocale();
  const panel = useId();
  const reversed = isReversed(search);
  // Open from the start if the address has something to correct.
  const [open, setOpen] = useState(reversed);
  const [unused, setUnused] = useState({ revision, from: false, to: false });
  if (unused.revision !== revision) setUnused({ revision, from: false, to: false });
  const note = useId();
  const problem = reversed
    ? t("reversedRange")
    : unused.from || unused.to
      ? t("dateNotUsed", { field: unused.from && unused.to ? "both" : unused.from ? "from" : "to" })
      : undefined;

  const projects = [
    [inbox, tasks("inbox")] as const,
    ...meta.projects.map(
      (project) =>
        [
          project.id,
          project.archived ? t("archived", { name: project.name }) : project.name,
        ] as const,
    ),
  ];
  const tags = meta.tags.map((tag) => [tag.id, tag.name] as const);
  const priorities = taskPriorities.map((value) => [value, tasks(`priority.${value}`)] as const);
  const more =
    search.projects.length +
    search.tags.length +
    search.priorities.length +
    (search.dueFrom ? 1 : 0) +
    (search.dueTo ? 1 : 0);

  return (
    <div className="flex flex-col gap-3">
      {/* The last one has the longest choices. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_1fr_1.35fr]">
        <Select
          label={t("status")}
          value={search.status}
          options={searchStatuses.map((value) => [value, t(`statuses.${value}`)] as const)}
          onChange={(status) => onStep({ status })}
        />
        <Select
          label={t("due")}
          value={search.due ?? ""}
          options={[
            ["", t("anyDue")] as const,
            ...dueFilters.map((value) => [value, t(`dues.${value}`)] as const),
          ]}
          onChange={(due) => onStep({ due: due || undefined })}
        />
        <Select
          label={t("sort")}
          value={search.sort}
          options={searchSorts.map((value) => [value, t(`sorts.${value}`)] as const)}
          // Each with its usual direction.
          onChange={(sort) => onStep({ sort, order: defaultOrder[sort] })}
        />
        <Select
          label={t("order")}
          value={search.order}
          options={sortOrders.map(
            (value) => [value, t(`orders.${search.sort}.${value}`)] as const,
          )}
          onChange={(order) => onStep({ order })}
        />
      </div>
      <Button
        variant="secondary"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="self-start"
      >
        <SlidersHorizontal aria-hidden="true" className="size-4" />
        {more > 0 ? t("moreChosen", { count: formatNumber(more, { locale }) }) : t("more")}
        {open ? (
          <ChevronUp aria-hidden="true" className="size-4" />
        ) : (
          <ChevronDown aria-hidden="true" className="size-4" />
        )}
      </Button>
      {/* Also when the panel is closed, so that it is never left unsaid. */}
      {!open && problem && <p className="text-sm text-danger">{problem}</p>}
      {/* Hidden, not removed: what was typed into a date stays. */}
      <div
        id={panel}
        hidden={!open}
        className="flex flex-col gap-4 rounded-md border border-border bg-surface p-3"
      >
          <Checks
            legend={t("priorities")}
            options={priorities}
            chosen={search.priorities}
            onChange={(chosen) =>
              onStep({ priorities: taskPriorities.filter((value) => chosen.includes(value)) })
            }
          />
          <Checks
            legend={t("projects")}
            options={projects}
            chosen={search.projects}
            onChange={(chosen) => onStep({ projects: chosen })}
          />
          <Checks
            legend={t("tags")}
            hint={t("allTags")}
            options={tags}
            chosen={search.tags}
            onChange={(chosen) => onStep({ tags: chosen })}
          />
          <fieldset>
            <legend className="font-medium">{t("range")}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(["from", "to"] as const).map((end) => {
                const key = end === "from" ? "dueFrom" : "dueTo";
                return (
                  <DateFilter
                    key={`${end} ${revision}`}
                    label={t(end)}
                    value={search[key] ?? ""}
                    invalid={unused[end] || (reversed && end === "to")}
                    describedBy={problem ? note : undefined}
                    onUnused={(now) => setUnused((all) => ({ ...all, [end]: now }))}
                    onChange={(value, mode) => onStep({ [key]: value || undefined }, mode)}
                  />
                );
              })}
            </div>
            {problem && (
              <p id={note} className="mt-1 text-sm text-danger">
                {problem}
              </p>
            )}
          </fieldset>
        </div>
    </div>
  );
}

/** The active filters, each with a button that takes it away. */
export function FilterChips({
  search,
  meta,
  onStep,
  onRemoved,
}: Props & { onRemoved: (container: HTMLElement | null, index: number) => void }) {
  const t = useTranslations("Search");
  const tasks = useTranslations("Tasks");
  const locale = useLocale();
  const day = (date: string) => formatPlainDate(date, { locale });
  const without = <T extends string>(values: T[], value: T) =>
    values.filter((other) => other !== value);

  // A date of a reversed range is not applied.
  const range = (text: string) => (isReversed(search) ? t("chip.ignored", { name: text }) : text);

  const chips: { key: string; text: ReactNode; values: Partial<TaskSearch> }[] = [
    ...(search.status === "open"
      ? []
      : [{ key: "status", text: t("chip.status", { name: t(`statuses.${search.status}`) }), values: { status: "open" as const } }]),
    ...(search.due
      ? [{ key: "due", text: t(`dues.${search.due}`), values: { due: undefined } }]
      : []),
    ...(search.dueFrom
      ? [
          {
            key: "from",
            text: range(t("chip.from", { date: day(search.dueFrom) })),
            values: { dueFrom: undefined },
          },
        ]
      : []),
    ...(search.dueTo
      ? [
          {
            key: "to",
            text: range(t("chip.to", { date: day(search.dueTo) })),
            values: { dueTo: undefined },
          },
        ]
      : []),
    ...search.priorities.map((value) => ({
      key: value,
      text: tasks(`priorityLabel.${value as "low"}`),
      values: { priorities: without(search.priorities, value) },
    })),
    ...search.projects.map((id) => ({
      key: id,
      text: t("chip.project", {
        name:
          id === inbox
            ? tasks("inbox")
            : (meta.projects.find((project) => project.id === id)?.name ?? ""),
      }),
      values: { projects: without(search.projects, id) },
    })),
    ...search.tags.map((id) => ({
      key: id,
      text: t("chip.tag", { name: meta.tags.find((tag) => tag.id === id)?.name ?? "" }),
      values: { tags: without(search.tags, id) },
    })),
  ];
  // "None" has no label of its own as a priority.
  for (const chip of chips) if (chip.key === "none") chip.text = t("chip.noPriority");
  if (chips.length === 0) return null;

  return (
    <ul aria-label={t("active")} className="flex flex-wrap gap-2">
      {chips.map((chip, index) => (
        <li key={chip.key} className="max-w-full">
          <button
            type="button"
            onClick={(event) => {
              const list = event.currentTarget.closest("ul");
              onStep(chip.values);
              onRemoved(list, index);
            }}
            className="flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-md bg-accent-soft px-3 text-left hover:underline"
          >
            <span className="min-w-0 break-words">{chip.text}</span>
            <X aria-hidden="true" className="size-4 shrink-0" />
            <span className="sr-only">{t("chip.remove")}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
