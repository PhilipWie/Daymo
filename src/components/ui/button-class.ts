// Apart from the button, so that server components can style links with it.
const variants = {
  primary: "bg-accent px-5 font-semibold text-on-accent hover:brightness-95",
  secondary: "bg-control px-4 font-medium text-text-strong hover:brightness-95",
  /** For the action of a row, which is less than the main one of a page. */
  soft: "bg-control-soft px-4 font-medium text-text-strong hover:brightness-95",
  quiet: "px-4 font-medium text-accent-ink hover:bg-surface-hover",
  danger: "bg-danger-soft px-4 font-semibold text-danger-ink hover:brightness-95",
  /** On the accent panel of the focus timer. */
  onAccent: "bg-on-accent px-5 font-semibold text-accent-deep hover:brightness-95",
  ghostOnAccent: "border border-on-accent-muted px-4 font-medium text-on-accent hover:bg-accent-deep",
  /** Only an icon, which needs an accessible name. */
  icon: "w-11 shrink-0 bg-control-soft text-text-strong hover:brightness-95",
  /** An icon whose action is on. */
  iconActive: "w-11 shrink-0 bg-accent text-on-accent hover:brightness-95",
};

export type ButtonVariant = keyof typeof variants;

/** The look of a button, also for links. */
export function buttonClass(variant: ButtonVariant = "primary"): string {
  return `inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-control ${variants[variant]}`;
}
