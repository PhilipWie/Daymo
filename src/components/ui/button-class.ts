// Apart from the button, so that server components can style links with it.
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
