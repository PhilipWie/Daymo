// The notes of a new or present entry.
import { useTranslations } from "next-intl";
import { useId } from "react";

import { maxLength } from "@/lib/task-input";

type Props = {
  value: string;
  error?: string;
  readOnly: boolean;
  onChange: (notes: string) => void;
};

export function NotesField({ value, error, readOnly, onChange }: Props) {
  const t = useTranslations("Calendar");
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {t("notes")}
      </label>
      <textarea
        id={id}
        name="notes"
        rows={4}
        maxLength={maxLength.notes}
        value={value}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-control border border-input bg-surface px-3 py-2 aria-invalid:border-danger-ink"
      />
      {error && (
        <p id={errorId} className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}
