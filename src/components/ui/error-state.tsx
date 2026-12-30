import { CircleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type ErrorStateProps = {
  title: ReactNode;
  description: ReactNode;
  action?: ReactNode;
  icon?: LucideIcon;
  /** 1 if this is the whole page. */
  headingLevel?: 1 | 2;
};

export function ErrorState({
  title,
  description,
  action,
  icon: Icon = CircleAlert,
  headingLevel = 2,
}: ErrorStateProps) {
  const Heading = `h${headingLevel}` as const;

  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center md:py-24">
      <Icon aria-hidden="true" strokeWidth={1.5} className="mb-2 size-10 text-danger" />
      <Heading className="text-xl font-semibold">{title}</Heading>
      <p className="max-w-sm text-balance text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
