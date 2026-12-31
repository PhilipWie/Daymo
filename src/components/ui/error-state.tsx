import { CircleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

type ErrorStateProps = {
  title: ReactNode;
  description: ReactNode;
  action?: ReactNode;
  icon?: LucideIcon;
  /** 1 if this is the whole page. */
  headingLevel?: 1 | 2;
  /** To move the focus to the heading. */
  headingRef?: Ref<HTMLHeadingElement>;
};

export function ErrorState({
  title,
  description,
  action,
  icon: Icon = CircleAlert,
  headingLevel = 2,
  headingRef,
}: ErrorStateProps) {
  const Heading = `h${headingLevel}` as const;

  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center md:py-24">
      <span className="mb-2 rounded-card bg-danger-soft p-3 text-danger-ink">
        <Icon aria-hidden="true" strokeWidth={1.5} className="size-8" />
      </span>
      <Heading ref={headingRef} tabIndex={-1} className="font-display text-xl font-semibold focus:outline-none">
        {title}
      </Heading>
      <p className="max-w-sm text-balance text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
