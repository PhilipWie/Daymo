import type { ReactNode } from "react";

const tones = {
  neutral: "bg-control-soft text-text",
  accent: "bg-accent-soft text-accent-soft-ink",
};

/** A short label, such as who made a change. */
export function Pill({ tone = "neutral", children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return (
    <span className={`rounded-chip px-2.5 py-1 text-sm font-medium break-words ${tones[tone]}`}>
      {children}
    </span>
  );
}
