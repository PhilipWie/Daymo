// The colours of projects. A project stores the value, the app shows the token
// of that name, see `globals.css`. Imported by server and client code.
import { defaultProjectColor } from "./task-input";

export const projectColors = [
  { name: "slate", value: defaultProjectColor },
  { name: "red", value: "#b4483c" },
  { name: "orange", value: "#a8601a" },
  { name: "yellow", value: "#8a7512" },
  { name: "green", value: "#3f7d4a" },
  { name: "teal", value: "#1f7a7a" },
  { name: "blue", value: "#3566b0" },
  { name: "purple", value: "#7a52a8" },
] as const;

export type ProjectColor = (typeof projectColors)[number]["name"];

/** A value outside the palette, for example set through MCP, looks like the default. */
export const colorName = (value: string): ProjectColor =>
  projectColors.find((color) => color.value === value)?.name ?? "slate";
