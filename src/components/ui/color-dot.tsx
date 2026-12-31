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

/** For the name of a project as text. */
export const inkClasses: Record<ProjectColor, string> = {
  slate: "text-project-slate-ink",
  red: "text-project-red-ink",
  orange: "text-project-orange-ink",
  yellow: "text-project-yellow-ink",
  green: "text-project-green-ink",
  teal: "text-project-teal-ink",
  blue: "text-project-blue-ink",
  purple: "text-project-purple-ink",
};

/** A chip in the colour of a project, with its text. */
export const softClasses: Record<ProjectColor, string> = {
  slate: "bg-project-slate-soft text-project-slate-ink",
  red: "bg-project-red-soft text-project-red-ink",
  orange: "bg-project-orange-soft text-project-orange-ink",
  yellow: "bg-project-yellow-soft text-project-yellow-ink",
  green: "bg-project-green-soft text-project-green-ink",
  teal: "bg-project-teal-soft text-project-teal-ink",
  blue: "bg-project-blue-soft text-project-blue-ink",
  purple: "bg-project-purple-soft text-project-purple-ink",
};

/** The border of a check box, and what fills it once it is checked. */
export const checkClasses: Record<ProjectColor, [border: string, filled: string]> = {
  slate: ["border-project-slate", "bg-project-slate"],
  red: ["border-project-red", "bg-project-red"],
  orange: ["border-project-orange", "bg-project-orange"],
  yellow: ["border-project-yellow", "bg-project-yellow"],
  green: ["border-project-green", "bg-project-green"],
  teal: ["border-project-teal", "bg-project-teal"],
  blue: ["border-project-blue", "bg-project-blue"],
  purple: ["border-project-purple", "bg-project-purple"],
};

export const fillClasses: Record<ProjectColor, string> = {
  slate: "fill-project-slate",
  red: "fill-project-red",
  orange: "fill-project-orange",
  yellow: "fill-project-yellow",
  green: "fill-project-green",
  teal: "fill-project-teal",
  blue: "fill-project-blue",
  purple: "fill-project-purple",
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
