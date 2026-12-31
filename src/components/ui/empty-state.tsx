import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type EmptyStateProps = {
  icon: LucideIcon;
  title: ReactNode;
  description: ReactNode;
  action?: ReactNode;
};

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center md:py-24">
      <span className="mb-2 rounded-card bg-accent-soft p-3 text-accent-soft-ink">
        <Icon aria-hidden="true" strokeWidth={1.5} className="size-8" />
      </span>
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      <p className="max-w-sm text-balance text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
