// Long lists come in pages: `limit` and `offset` in, `nextOffset` out.
import { z } from "zod";

export const pageInput = (defaultSize: number, maxSize: number) => ({
  limit: z
    .int()
    .min(1)
    .max(maxSize)
    .default(defaultSize)
    .describe(`Entries in one answer, at most ${maxSize}.`),
  offset: z
    .int()
    .min(0)
    .max(1_000_000)
    .default(0)
    .describe("Entries to skip: the `nextOffset` of the answer before."),
});

export const pageOutput = {
  total: z.int().describe("All entries, not only those in this answer."),
  nextOffset: z.int().nullable().describe("Null after the last page."),
  note: z.string().optional().describe("How to get the rest."),
};

export function pageInfo(total: number, nextOffset: number | null) {
  const note =
    nextOffset === null
      ? undefined
      : `There is more. Call again with the same arguments and offset ${nextOffset}. ` +
        "If you changed something in between, start again at offset 0, or entries are skipped.";
  return { total, nextOffset, ...(note && { note }) };
}

/** One page of a list that a service returns as a whole. */
export function paginate<T>(all: T[], { limit, offset }: { limit: number; offset: number }) {
  const items = all.slice(offset, offset + limit);
  const end = offset + items.length;
  return { items, ...pageInfo(all.length, end < all.length ? end : null) };
}
