// The order within a list. A moved item gets the middle between its neighbours,
// so that moving changes only one item.
import { and, asc, eq, ne, sql, type SQL } from "drizzle-orm";

import type { projects, tasks } from "../db/schema";

import { notTrashed, type Reader } from "./queries";

export type Ordered = typeof tasks | typeof projects;

/**
 * The position for an item in the list that `list` selects: after the sibling
 * `after`, first for `null`, last without it. Returns null if `after` is not in
 * the list. Positions of trashed items count too, so that a restored item does
 * not share its position.
 */
export async function positionIn(
  read: Reader,
  table: Ordered,
  list: SQL | undefined,
  place: { id?: string; after?: string | null },
): Promise<string | null> {
  const { id, after } = place;
  const others = and(list, id ? ne(table.id, id) : undefined);
  const compute = async (expression: SQL, where: SQL | undefined) => {
    const [row] = await read
      .select({ position: sql<string>`trim_scale(${expression})` })
      .from(table)
      .where(where);
    return row!.position;
  };

  if (after === undefined) return compute(sql`coalesce(max(${table.position}), 0) + 1`, others);
  if (after === null) return compute(sql`coalesce(min(${table.position}), 1) - 1`, others);

  const [anchor] = await read
    .select({ position: table.position })
    .from(table)
    .where(and(others, eq(table.id, after), notTrashed(table)));
  if (!anchor) return null;
  const previous = sql`${anchor.position}::numeric`;
  // Multiplied, not divided: the result is exact. Without a next sibling this is
  // one more than the previous one.
  return compute(
    sql`(${previous} + coalesce(min(${table.position}), ${previous} + 2)) * 0.5`,
    and(others, sql`${table.position} > ${previous}`),
  );
}

/** Whether the item already follows `after` in the list, or is first for `null`. */
export async function isPlacedAfter(
  read: Reader,
  table: Ordered,
  list: SQL | undefined,
  id: string,
  after: string | null,
): Promise<boolean> {
  const siblings = await read
    .select({ id: table.id })
    .from(table)
    .where(and(list, notTrashed(table)))
    .orderBy(asc(table.position), asc(table.id));
  const index = siblings.findIndex((sibling) => sibling.id === id);
  return index >= 0 && (siblings[index - 1]?.id ?? null) === after;
}

/**
 * The position for an item that comes back to where it was: `wanted`, or between
 * it and the next one if another item of the list has it now.
 */
export async function positionNear(
  read: Reader,
  table: Ordered,
  list: SQL | undefined,
  id: string,
  wanted: string,
): Promise<string> {
  const others = and(list, ne(table.id, id));
  const former = sql`${wanted}::numeric`;
  const [row] = await read
    .select({
      taken: sql<boolean>`coalesce(bool_or(${table.position} = ${former}), false)`,
      after: sql<string>`trim_scale((${former} + coalesce(
        min(${table.position}) filter (where ${table.position} > ${former}),
        ${former} + 2)) * 0.5)`,
    })
    .from(table)
    .where(others);
  return row!.taken ? row!.after : wanted;
}
