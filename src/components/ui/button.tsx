"use client";

import { useTranslations } from "next-intl";
import type { ComponentProps, MouseEvent } from "react";

import { buttonClass, type ButtonVariant } from "./button-class";
import { Spinner } from "./spinner";

function block(event: MouseEvent) {
  // Also stops the submission of a form, with the Enter key as well.
  event.preventDefault();
  event.stopPropagation();
}

type ButtonProps = ComponentProps<"button"> & {
  variant?: ButtonVariant;
  /**
   * Shows a spinner and ignores clicks, but keeps the focus. Pass `false` while idle,
   * so that the change is announced.
   */
  pending?: boolean;
};

export function Button({
  variant,
  pending,
  type = "button",
  className = "",
  onClick,
  children,
  "aria-disabled": ariaDisabled,
  ...props
}: ButtonProps) {
  const t = useTranslations("Common");
  const disabled = ariaDisabled === true || ariaDisabled === "true";

  return (
    <>
      <button
        {...props}
        type={type}
        // Not `disabled`, which would move the focus away.
        aria-disabled={pending || disabled || undefined}
        onClick={pending || disabled ? block : onClick}
        className={`${buttonClass(variant)} aria-disabled:cursor-default ${disabled ? "opacity-60" : ""} ${className}`}
      >
        {pending && <Spinner className="size-4" />}
        {children}
      </button>
      {pending !== undefined && (
        <span role="status" className="sr-only">
          {pending ? t("pending") : ""}
        </span>
      )}
    </>
  );
}
