import type { ReactNode } from "react";

const tones = {
  neutral: "bg-control-soft text-text",
  accent: "bg-accent-soft text-accent-soft-ink",
  danger: "bg-danger-soft font-semibold text-danger-ink",
};

/** A short label, such as who made a change. */
export function Pill({ tone = "neutral", children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return (
    <span
      className={`max-w-full min-w-0 rounded-chip px-2.5 py-1 text-sm font-medium wrap-anywhere ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
