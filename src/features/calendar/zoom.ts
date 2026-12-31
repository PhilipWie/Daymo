// The sizes of the hours in day and week, as fixed steps. Their heights are in
// `globals.css`, by the `data-zoom` of the grid.
import { z } from "zod";

export const zoomCookieName = "daymo-calendar-zoom";

export const minZoom = -4;
export const maxZoom = 3;
export const defaultZoom = 0;

export const zoomSchema = z.int().min(minZoom).max(maxZoom);

/** The step of a cookie, or the default for anything else. */
export function parseZoom(value: string | undefined): number {
  const step = value && /^-?\d$/.test(value) ? zoomSchema.safeParse(Number(value)) : null;
  return step?.success ? step.data : defaultZoom;
}

/**
 * By step, from `minZoom` on. Rendering goes by the height of an hour on a
 * desktop, which is never more than that of a phone. The minimum keeps a short piece at least
 * 24 px high, and at the largest step a phone at least 44 px. Both depend on the step only, so that the server and the browser
 * render the same.
 */
const hourHeights = [16, 24, 32, 40, 52, 76, 112, 160];
/** Only for moving between the steps, which the styles do otherwise. */
const phoneHourHeights = [16, 24, 36, 56, 88, 112, 136, 160];
const pieceMinutes = [90, 65, 50, 40, 30, 25, 20, 17];

export const hourHeight = (zoom: number, wide = true) =>
  (wide ? hourHeights : phoneHourHeights)[zoom - minZoom]!;
/** The step whose height is closest in proportion. */
export function nearestZoom(height: number, wide: boolean) {
  let nearest = minZoom;
  const off = (zoom: number) => Math.abs(Math.log(height / hourHeight(zoom, wide)));
  for (let zoom = minZoom + 1; zoom <= maxZoom; zoom += 1) {
    if (off(zoom) < off(nearest)) nearest = zoom;
  }
  return nearest;
}
export const minPieceMinutes = (zoom: number) => pieceMinutes[zoom - minZoom]!;
/** Every how many hours the axis has a label: in the smallest step, they would touch. */
export const hourLabelEvery = (zoom: number) => (zoom === minZoom ? 2 : 1);
