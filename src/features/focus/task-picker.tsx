"use client";

// Chooses the open task of a focus session, with the search of the app.
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/text-field";
import { ask } from "@/features/search/api";
import { searchLimits } from "@/lib/task-search";

export type ChosenTask = { id: string; title: string };

const SHOWN = 20;
const TYPING_PAUSE = 250;

type Found = { text: string; tasks: ChosenTask[]; total: number } | { text: string; failed: true };

function Results({ onChoose, text }: { text: string; onChoose: (task: ChosenTask) => void }) {
  const t = useTranslations("Focus");
  const [found, setFound] = useState<Found>();

  useEffect(() => {
    const cancel = new AbortController();
    const timer = setTimeout(async () => {
      const query = new URLSearchParams(text ? { q: text } : {}).toString();
      const reply = await ask({ type: "search", query, shown: [] }, cancel.signal);
      if (cancel.signal.aborted) return;
      setFound(
        "status" in reply
          ? { text, failed: true }
          : {
              text,
              tasks: reply.items.slice(0, SHOWN).map(({ id, title }) => ({ id, title })),
              total: reply.total,
            },
      );
    }, TYPING_PAUSE);
    return () => {
      clearTimeout(timer);
      cancel.abort();
    };
  }, [text]);

  const status = !found
    ? t("picker.loading")
    : "failed" in found
      ? t("picker.failed")
      : found.total === 0
        ? t("picker.none")
        : found.total > SHOWN
          ? t("picker.more", { count: SHOWN, total: found.total })
          : t("picker.found", { count: found.total });

  return (
    <>
      <p role="status" className="mt-2 text-sm text-muted">
        {status}
      </p>
      {found && "tasks" in found && (
        <ul className="mt-1 flex max-h-[45dvh] flex-col overflow-y-auto p-1">
          {found.tasks.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                onClick={() => onChoose(task)}
                className="min-h-11 w-full cursor-pointer rounded-control px-3 py-2 text-left break-words hover:bg-surface-hover"
              >
                {task.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type Props = { task?: ChosenTask; onChange: (task?: ChosenTask) => void };

export function TaskPicker({ task, onChange }: Props) {
  const t = useTranslations("Focus");
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        ref={opener}
        variant="ghostOnAccent"
        className="max-w-full py-1 text-left"
        aria-haspopup="dialog"
        onClick={() => {
          setText("");
          setOpen(true);
        }}
      >
        <span className="min-w-0 break-words">
          {task ? t("picker.chosen", { title: task.title }) : t("picker.choose")}
        </span>
      </Button>
      {task && (
        <Button
          variant="ghostOnAccent"
          onClick={() => {
            onChange(undefined);
            opener.current?.focus();
          }}
        >
          {t("picker.clear")}
        </Button>
      )}
      {/* Outside the form of the start, which Enter in the search would send. */}
      {open &&
        createPortal(
          <Dialog open onClose={close} title={t("picker.title")} initialFocus={input}>
            <TextField
              ref={input}
              type="search"
              autoComplete="off"
              maxLength={searchLimits.textLength}
              label={t("picker.search")}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <Results
              text={text}
              onChoose={(chosen) => {
                onChange(chosen);
                close();
              }}
            />
          </Dialog>,
          document.body,
        )}
    </div>
  );
}
