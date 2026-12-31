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

// The dark values in both themes, for the dark navigation and headers.
const onNavClasses: Record<ProjectColor, string> = {
  slate: "text-project-slate-on-nav",
  red: "text-project-red-on-nav",
  orange: "text-project-orange-on-nav",
  yellow: "text-project-yellow-on-nav",
  green: "text-project-green-on-nav",
  teal: "text-project-teal-on-nav",
  blue: "text-project-blue-on-nav",
  purple: "text-project-purple-on-nav",
};

/** The colour of a project. Decoration only: its name always stands next to it. */
export function ColorDot({
  color,
  className = "size-3",
  onNav,
}: {
  color: string;
  className?: string;
  onNav?: boolean;
}) {
  return (
    <svg aria-hidden="true" viewBox="0 0 12 12" className={`shrink-0 ${(onNav ? onNavClasses : classes)[colorName(color)]} ${className}`}>
      <circle cx="6" cy="6" r="6" fill="currentColor" />
    </svg>
  );
}
