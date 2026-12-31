import type { ProjectColor } from "@/lib/project-colors";
import { colorName } from "@/lib/project-colors";

// Written out, so that Tailwind finds the classes.
const classes: Record<ProjectColor, string> = {
  slate: "text-project-slate",
  red: "text-project-red",
  orange: "text-project-orange",
  yellow: "text-project-yellow",
  green: "text-project-green",
  teal: "text-project-teal",
  blue: "text-project-blue",
  purple: "text-project-purple",
};

/** The colour of a project. Decoration only: its name always stands next to it. */
export function ColorDot({ color, className = "size-3" }: { color: string; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 12 12" className={`shrink-0 ${classes[colorName(color)]} ${className}`}>
      <circle cx="6" cy="6" r="6" fill="currentColor" />
    </svg>
  );
}
