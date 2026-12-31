import { useId, type ComponentProps, type ReactNode } from "react";

type TextFieldProps = ComponentProps<"input"> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** The form reads the error out itself. */
  announced?: boolean;
};

/** A text input with its label, hint and error message. */
export function TextField({
  label,
  hint,
  error,
  announced,
  className = "",
  ...props
}: TextFieldProps) {
  const generatedId = useId();
  const id = props.id ?? generatedId;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [props["aria-describedby"], hintId, errorId].filter(Boolean).join(" ");

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        {...props}
        id={id}
        aria-describedby={describedBy || undefined}
        aria-invalid={error ? true : props["aria-invalid"]}
        className={`min-h-11 w-full rounded-control border border-input bg-surface px-3 aria-invalid:border-danger-ink ${className}`}
      />
      {hint && (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        // Moving the focus to the field says nothing if it is there already.
        <p id={errorId} role={announced ? undefined : "alert"} className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}
