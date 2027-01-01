import { useId, type ReactNode } from "react";

/** The white box of the design, around rows or a state. Phones have a white page, so a border. */
export const cardClass =
  "rounded-card bg-surface p-1.5 shadow-card max-md:border max-md:border-border";

/** A setting with its name at the start and its controls at the end, in a card. */
export const settingClass =
  "flex min-h-17 flex-wrap items-center justify-between gap-x-5 gap-y-2 px-3.5 py-2.5";

/** A card with its title above it. */
export function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  const id = useId();

  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2.5 px-1 font-display text-xl font-semibold">
        {title}
      </h2>
      <div className={cardClass}>{children}</div>
    </section>
  );
}
