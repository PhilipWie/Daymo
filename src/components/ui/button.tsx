import { useTranslations } from "next-intl";
import type { ComponentProps, MouseEvent } from "react";

import { Spinner } from "./spinner";

const variants = {
  primary: "bg-accent text-accent-text hover:bg-accent/90",
  secondary: "border border-control hover:bg-accent-soft",
  quiet: "text-accent hover:bg-accent-soft",
  danger: "bg-danger text-danger-text hover:bg-danger/90",
};

export type ButtonVariant = keyof typeof variants;

/** The look of a button, also for links. */
export function buttonClass(variant: ButtonVariant = "primary"): string {
  return `inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-md px-4 font-medium ${variants[variant]}`;
}

function block(event: MouseEvent) {
  event.preventDefault();
}

type ButtonProps = ComponentProps<"button"> & {
  variant?: ButtonVariant;
  /** Shows a spinner and ignores clicks, but keeps the focus. Only for client components. */
  pending?: boolean;
};

export function Button({
  variant,
  pending = false,
  type = "button",
  className = "",
  onClick,
  children,
  ...props
}: ButtonProps) {
  const t = useTranslations("Common");

  return (
    <button
      {...props}
      type={type}
      // Not `disabled`, which would move the focus away.
      aria-disabled={pending || props["aria-disabled"]}
      onClick={pending ? block : onClick}
      className={`${buttonClass(variant)} aria-disabled:cursor-default ${className}`}
    >
      {pending && <Spinner className="size-4" />}
      {children}
      {pending && <span className="sr-only">{t("pending")}</span>}
    </button>
  );
}
