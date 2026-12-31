"use client";

import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";

import { addTag, cleanTagName, tagLabel, tagNamed } from "./draft";
import type { TagView } from "./types";

type TagFieldProps = {
  tags: string[];
  /** What is typed and not chosen yet. */
  text: string;
  known: TagView[];
  error?: string;
  readOnly: boolean;
  onChange: (tags: string[], text: string) => void;
};

/**
 * Chooses tags from the existing ones and creates new ones while typing, by
 * keyboard and by touch. An ARIA combobox with a list; the Enter key never
 * submits the form around it.
 */
export function TagField({ tags, text, known, error, readOnly, onChange }: TagFieldProps) {
  const t = useTranslations("Tasks");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const chosen = tags.flatMap((key) => {
    const name = tagLabel(key, known);
    return name === undefined ? [] : [{ key, name }];
  });
  const name = cleanTagName(text);
  const matches = known.filter(
    (tag) =>
      !tags.includes(tag.id) && tag.name.toLowerCase().includes(name.toLowerCase()),
  );
  const creates = name && !tagNamed(name, known) && !chosen.some((tag) => tag.name === name);
  const options = [
    ...matches.map((tag) => ({ value: tag.name, label: tag.name, create: false })),
    ...(creates ? [{ value: name, label: t("createTag", { name }), create: true }] : []),
  ];
  const shown = open && !readOnly && options.length > 0;
  // While typing, Enter takes the first match.
  const current = !shown ? -1 : active >= 0 ? Math.min(active, options.length - 1) : name ? 0 : -1;

  function choose(value: string) {
    onChange(addTag(tags, value, known), "");
    setActive(-1);
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {t("field.tags")}
      </label>
      {chosen.length > 0 && (
        <ul aria-label={t("chosenTags")} className="flex flex-wrap gap-2">
          {chosen.map((tag) => (
            <li
              key={tag.key}
              className="flex max-w-full items-center rounded-chip border border-border bg-surface pl-3"
            >
              <span className="min-w-0 break-words">{tag.name}</span>
              <Button
                variant="quiet"
                aria-label={t("removeTag", { name: tag.name })}
                aria-disabled={readOnly}
                // Leaving the field would close the list below it, and with that
                // move this button away from under the finger.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(
                    tags.filter((key) => key !== tag.key),
                    text,
                  );
                  // The button goes away.
                  document.querySelector<HTMLElement>(`[id="${id}"]`)?.focus();
                }}
                className="px-0!"
              >
                <X aria-hidden="true" className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        name="tags"
        role="combobox"
        aria-expanded={shown}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={current >= 0 ? `${id}-${current}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : `${id}-hint`}
        autoComplete="off"
        enterKeyHint="enter"
        value={text}
        readOnly={readOnly}
        onChange={(event) => {
          setOpen(true);
          setActive(-1);
          onChange(tags, event.target.value);
        }}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!shown) return setOpen(true);
            const step = event.key === "ArrowDown" ? 1 : -1;
            const from = current < 0 && step < 0 ? 0 : current;
            setActive((from + step + options.length) % options.length);
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (readOnly) return;
            if (current >= 0) choose(options[current]!.value);
            else if (name) choose(name);
          } else if (event.key === "Escape" && shown) {
            // Closes the list, not the dialog.
            event.preventDefault();
            setOpen(false);
          }
        }}
        className="min-h-11 w-full rounded-control border border-input bg-surface px-3 aria-invalid:border-danger-ink"
      />
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label={t("field.tags")}
        hidden={!shown}
        className="max-h-48 overflow-y-auto rounded-control border border-input p-1"
      >
        {options.map((option, index) => (
          <li
            key={option.create ? "new" : option.value}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === current}
            // The field keeps the focus, and with it the keyboard of a phone.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(option.value)}
            ref={(element) => {
              if (index === current) element?.scrollIntoView({ block: "nearest" });
            }}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-3 break-all outline-focus-ring hover:bg-surface-hover aria-selected:bg-accent-soft aria-selected:outline-2 aria-selected:-outline-offset-2"
          >
            {option.create && <Plus aria-hidden="true" className="size-4 shrink-0" />}
            {option.label}
          </li>
        ))}
      </ul>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      ) : (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {t("tagHint")}
        </p>
      )}
    </div>
  );
}
