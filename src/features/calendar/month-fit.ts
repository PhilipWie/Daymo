// How the entries of a day of the phone's month share its lines. Plain logic,
// which `phone-month.tsx` feeds.

/** One entry takes no more, however much room there is. */
export const MAX_LINES = 4;

// In rem, as in the classes of `phone-month.tsx`: a line of text, the padding of
// a block above and below it, and the gap between blocks.
const LINE = 1;
const PADDING = 0.25;
const GAP = 0.125;

/** How many lines of text `count` entries can have in `height` rem, the "+n" among them. */
export function linesThatFit(height: number, count: number): number {
  const room = height + 0.001;
  const all = Math.floor((room - count * PADDING - (count - 1) * GAP) / LINE);
  if (all >= count) return all;
  // Blocks of one line, and below them the "+n".
  const blocks = Math.floor((room - LINE) / (LINE + PADDING + GAP));
  return Math.max(0, Math.min(blocks, count - 2) + 1);
}

/**
 * The lines of each entry that is shown, and how many entries are left out. If
 * not all fit, one of the `lines` is for saying how many.
 */
export function fitLines(count: number, lines: number): { shown: number[]; more: number } {
  if (count > lines) {
    const shown = Array<number>(Math.max(lines - 1, 0)).fill(1);
    return { shown, more: count - shown.length };
  }
  // The spare lines are dealt out from the first entry on.
  const shown = Array.from({ length: count }, (_, index) =>
    Math.min(MAX_LINES, Math.floor(lines / count) + (index < lines % count ? 1 : 0)),
  );
  return { shown, more: 0 };
}

// In rem, as in the classes of `month-view.tsx`: an entry and the gap above it.
const ENTRY = 1.5;
const BETWEEN = 0.125;

/** A cell of the month of a wide screen has no more lines than this. */
export const CELL_LINES = 3;

/**
 * How many lines a cell of a wide screen has in `height` rem, at least the one
 * that says how many are left out.
 */
export function cellLines(height: number): number {
  const lines = Math.floor((height + BETWEEN + 0.001) / (ENTRY + BETWEEN));
  return Math.min(CELL_LINES, Math.max(1, lines));
}
