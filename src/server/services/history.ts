// Reads the audit log: the history, one entry for each change, and the versions
// that a change left behind. Writing it is the job of `change.ts`, undoing that
// of `undo.ts`. Only the changes of the last 6 months are listed.
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";

import type { FocusKind, FocusStatus } from "../../lib/focus";
import { listHistorySchema } from "../../lib/task-input";
import type { AuditAction, AuditedEntity } from "../../lib/task-values";
import { getDb, type Database } from "../db/client";
import { apiTokens, auditLog } from "../db/schema";

import type { Actor, Author } from "./actor";
import { historyStart } from "./change";
import { convertedSince, readConversionSeq } from "./conversion";
import { shower, titleText, titleValue } from "./history-values";
import { statesOf } from "./item-states";
import { kindNames, kindOf } from "./kinds";
import { withoutQueryDetails } from "./query-error";
import { isAnyOf } from "./records";
import { ok, parse, type ReadResult } from "./results";
import {
  conflictsOf,
  differences,
  differingKeys,
  isPurged,
  isWholeItem,
  keyedFields,
  obstacleOf,
  onKeys,
  same,
  type ChangedItem,
  type Obstacle,
  type Snapshot,
} from "./snapshot";
import { undoneBy } from "./undo-links";

/** A change with more items lists this many and the total. */
export const MAX_ITEMS = 50;

export type FieldChange = {
  field: string;
  before: unknown;
  after: unknown;
  /** A long text was cut on one of the sides. */
  truncated?: true;
};

export type HistoryItem = {
  kind: AuditedEntity;
  id: string;
  action: AuditAction;
  /** The title or name after the change. Null if the item was deleted for good. */
  title: string | null;
  /** The item was deleted for good, so the history has no content of it. */
  purged: boolean;
  /** A task with a parent. */
  subtask: boolean;
  /** A later occurrence of a repeating task. */
  occurrence: boolean;
  /** Its place in the order of its list changed. */
  reordered: boolean;
  /** Of an event with times of day: its own zones, before and after. */
  timeZones?: string[];
  /** Of a focus session or break: what it is, and how the change left it. */
  session?: { kind: FocusKind; status: FocusStatus };
  fields: FieldChange[];
};

/**
 * `changed_since` means that a field has another value than the change wrote. A
 * change with more than `MAX_ITEMS` items is not checked for that here. Undoing
 * can still refuse for other reasons, which depend on other items.
 */
export type UndoState =
  | { possible: true }
  | {
      possible: false;
      /** `nothing_to_undo`: only a place in a list changed, which the item has left. */
      reason: "already_undone" | "changed_since" | "nothing_to_undo" | "converted" | Obstacle;
    };

export type HistoryEntry = {
  changeId: string;
  actor: Actor;
  /** The API token of an MCP change. */
  tokenId: string | null;
  /** Its name, also if it is revoked. Null if the user has no such token. */
  tokenName: string | null;
  createdAt: Date;
  /** Set if this change is an undo. */
  undoOf: { changeId: string; actor: Actor; tokenName: string | null; createdAt: Date } | null;
  /**
   * Of an undo: the items of the change that was made in the first place, which
   * say what the user acted on.
   */
  origin?: Pick<HistoryItem, "kind" | "id" | "action" | "subtask">[];
  /** The undo of this change, as long as it is not undone itself. */
  undoneBy: string | null;
  undo: UndoState;
  items: HistoryItem[];
  totalItems: number;
};

export type HistoryPage = {
  /** The newest first. */
  entries: HistoryEntry[];
  /** Pass it as `before` to read on. Null at the end. */
  nextBefore: number | null;
};

type Position = { change_id: string; first_seq: string };
type ItemFilter = { kind: AuditedEntity; id: string } | undefined;

/**
 * The first number that is young enough to be listed. Found by time, so that the
 * older rows are not read one by one.
 */
async function lowestListed(read: Pick<Database, "select">) {
  const [first] = await read
    .select({ seq: auditLog.seq })
    .from(auditLog)
    .where(gte(auditLog.createdAt, historyStart))
    .orderBy(asc(auditLog.createdAt), asc(auditLog.seq))
    .limit(1);
  return first?.seq ?? null;
}

/**
 * The changes below `before`, newest first. The rows of one change have numbers
 * in a row, because actions take turns, so this jumps from change to change
 * instead of grouping the whole log.
 */
async function changesBefore(
  read: Pick<Database, "select" | "execute">,
  before: number | undefined,
  item: ItemFilter,
  limit: number,
) {
  const lowest = await lowestListed(read);
  if (lowest === null) return [];
  if (item) {
    // An item has one row in a change.
    const rows = await read
      .select({ changeId: auditLog.changeId, seq: auditLog.seq })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, item.kind),
          eq(auditLog.entityId, item.id),
          gte(auditLog.seq, lowest),
          before ? lt(auditLog.seq, before) : undefined,
        ),
      )
      .orderBy(desc(auditLog.seq))
      .limit(limit);
    return rows.map((row) => ({ changeId: row.changeId, seq: row.seq! }));
  }
  const newest = (below: ReturnType<typeof sql>) => sql`
    select found.change_id,
      (select min(seq) from audit_log where change_id = found.change_id) as first_seq
    from (
      select change_id from audit_log where seq >= ${lowest} ${below} order by seq desc limit 1
    ) as found`;
  const result = await read.execute<Position>(sql`
    with recursive page(change_id, first_seq, n) as (
      select start.change_id, start.first_seq, 1
      from (${newest(before ? sql`and seq < ${before}` : sql``)}) as start
      union all
      select next.change_id, next.first_seq, page.n + 1
      from page
      cross join lateral (${newest(sql`and seq < page.first_seq`)}) as next
      where page.n < ${limit}
    )
    select change_id, first_seq from page order by n`);
  return result.rows.map((row) => ({ changeId: row.change_id, seq: Number(row.first_seq) }));
}

type Row = {
  change_id: string;
  actor: Actor;
  token_id: string | null;
  action: AuditAction;
  entity_type: AuditedEntity;
  entity_id: string;
  undo_of: string | null;
  before: Snapshot | null;
  after: Snapshot | null;
  created_at: string;
  total: number;
  purged: boolean;
  seq: string;
};

// Of each change the items to show: by the rank of their kind, and before all of
// them the item whose history it is.
async function itemsOf(
  read: Pick<Database, "execute">,
  changeIds: string[],
  item: ItemFilter,
) {
  const rank = sql.join(
    kindNames().map((kind) => sql`when ${kind} then ${kindOf(kind).history?.listRank ?? 0}::int`),
    sql` `,
  );
  const result = await read.execute<Row>(sql`
    select * from (
      select change_id, actor, token_id, action, entity_type, entity_id, undo_of,
        before, after, created_at, seq,
        count(*) over (partition by change_id)::int as total,
        bool_or(before is null and after is null) over (partition by change_id) as purged,
        row_number() over (
          partition by change_id
          order by ${item ? sql`(entity_id = ${item.id}) desc,` : sql``}
            case entity_type ${rank} end, seq
        ) as place
      from audit_log
      where ${isAnyOf(auditLog.changeId, changeIds)}
    ) as rows
    where place <= ${MAX_ITEMS}
    order by change_id, place`);
  return result.rows;
}

/** The change at the start of each chain of undos, by the change that was undone. */
async function firstChanges(read: Pick<Database, "selectDistinct">, undone: string[]) {
  const roots = new Map(undone.map((id) => [id, id]));
  let targets = undone;
  while (targets.length > 0) {
    const found = await read
      .selectDistinct({ changeId: auditLog.changeId, undoOf: auditLog.undoOf })
      .from(auditLog)
      .where(and(inArray(auditLog.changeId, targets), isNotNull(auditLog.undoOf)));
    const before = new Map(found.map((row) => [row.changeId, row.undoOf!]));
    for (const [id, root] of roots) roots.set(id, before.get(root) ?? root);
    targets = [...before.values()];
  }
  return roots;
}

/**
 * Whether undoing would write nothing: the change only moved items within a
 * list, and they are in another one by now.
 */
function writesNothing(items: ChangedItem[], current: ReadonlyMap<string, Snapshot>) {
  return items.every(({ kind, id, before, after }) => {
    const fields = kindOf(kind).list?.fields ?? [];
    const now = current.get(id);
    if (!before || !after || !now) return false;
    return (
      differences(before, after).every((name) => name === "position") &&
      !fields.every((name) => same(now[name], after[name]))
    );
  });
}

// Not shown as differences, for every kind: set by the database, or said by the
// action.
const hidden = ["position", "deletedAt"];

/** The names of the fields to show for a row. */
function shownFields({ kind, before, after }: ChangedItem): string[] {
  const rules = kindOf(kind).history;
  const names = differences(before ?? {}, after ?? {}).filter(
    (name) => !hidden.includes(name) && !rules?.hidden?.includes(name),
  );
  if (before && after) return names;
  const whole = (after ?? before)!;
  const empty = (field: string, value: unknown) =>
    value === null ||
    value === "" ||
    value === rules?.defaults?.[field] ||
    (Array.isArray(value) && value.length === 0);
  return names.filter(
    (name) => !empty(name, whole[name]) && !rules?.hiddenWhenNew?.includes(name),
  );
}

/** The names of the tokens of this user. A revoked one keeps its name. */
async function tokenNames(
  read: Pick<Database, "select">,
  by: Author,
  tokenIds: (string | null)[],
) {
  const ids = [...new Set(tokenIds.flatMap((id) => id ?? []))];
  if (ids.length === 0) return new Map<string, string>();
  const found = await read
    .select({ id: apiTokens.id, name: apiTokens.name })
    .from(apiTokens)
    .where(and(isAnyOf(apiTokens.id, ids), eq(apiTokens.userId, by.userId)));
  return new Map(found.map((token) => [token.id, token.name]));
}

export async function listHistory(
  by: Author,
  input: unknown = {},
  db: Database = getDb(),
): Promise<ReadResult<HistoryPage>> {
  const { data, failure } = parse(listHistorySchema, input);
  if (failure) return failure;
  const { before, limit, item } = data;

  return withoutQueryDetails(() =>
    // One snapshot, so that the entries and what they say about undoing agree.
    db.transaction(
      async (tx) => {
        const found = await changesBefore(tx, before, item, limit + 1);
        const page = found.slice(0, limit);
        if (page.length === 0) return ok({ entries: [], nextBefore: null });
        const changeIds = page.map((change) => change.changeId);

        const rows = await itemsOf(tx, changeIds, item);
        const changes = new Map<string, (Row & ChangedItem)[]>();
        for (const row of rows) {
          const changed = { ...row, kind: row.entity_type, id: row.entity_id };
          const list = changes.get(row.change_id);
          if (list) list.push(changed);
          else changes.set(row.change_id, [changed]);
        }

        const undone = await undoneBy(tx, changeIds);
        const originalIds = [...new Set(rows.flatMap((row) => row.undo_of ?? []))];
        const originals = originalIds.length
          ? await tx
              .selectDistinct({
                changeId: auditLog.changeId,
                actor: auditLog.actor,
                tokenId: auditLog.tokenId,
                createdAt: auditLog.createdAt,
              })
              .from(auditLog)
              .where(inArray(auditLog.changeId, originalIds))
          : [];
        const tokens = await tokenNames(tx, by, [
          ...rows.map((row) => row.token_id),
          ...originals.map((row) => row.tokenId),
        ]);
        const nameOf = (tokenId: string | null) => tokens.get(tokenId ?? "") ?? null;
        const original = new Map(
          originals.map(({ tokenId, ...row }) => [
            row.changeId,
            { ...row, tokenName: nameOf(tokenId) },
          ]),
        );

        const roots = await firstChanges(tx, originalIds);
        const rootRows = originalIds.length
          ? await itemsOf(tx, [...new Set(roots.values())], undefined)
          : [];

        const changed = [...changes.values()].flat();
        const { current, tagIds } = await statesOf(tx, changed);
        const show = await shower(
          tx,
          changed.flatMap((row) => [
            titleValue(row.kind, row.after ?? row.before),
            ...shownFields(row).flatMap((field): Parameters<typeof shower>[1] => [
              [row.kind, field, row.before?.[field]],
              [row.kind, field, row.after?.[field]],
            ]),
          ]),
        );

        const converted = await readConversionSeq(tx);
        const undoState = (items: (Row & ChangedItem)[]): UndoState => {
          const { change_id: changeId, total, purged } = items[0]!;
          if (undone.has(changeId)) return { possible: false, reason: "already_undone" };
          if (purged) return { possible: false, reason: "deleted_for_good" };
          if (convertedSince(items, Number(items[0]!.seq), converted, current)) {
            return { possible: false, reason: "converted" };
          }
          if (total > items.length) return { possible: true };
          const obstacle = obstacleOf(items, current, tagIds);
          if (obstacle) return { possible: false, reason: obstacle };
          const stands = (row: ChangedItem) =>
            conflictsOf(row, current.get(row.id), { whole: isWholeItem(row, items), tagIds });
          if (items.some((row) => stands(row).length > 0)) {
            return { possible: false, reason: "changed_since" };
          }
          return writesNothing(items, current)
            ? { possible: false, reason: "nothing_to_undo" }
            : { possible: true };
        };

        const toItem = (row: Row & ChangedItem): HistoryItem => {
          const state = row.after ?? row.before;
          return {
            kind: row.kind,
            id: row.id,
            ...(row.kind === "focus_session" &&
              state && {
                session: {
                  kind: state.kind as FocusKind,
                  status: state.status as FocusStatus,
                },
              }),
            action: row.action,
            title: titleText(show(...titleValue(row.kind, row.after ?? row.before))),
            purged: isPurged(row),
            subtask: !!(row.after ?? row.before)?.parentId,
            occurrence: !!(
              (row.after ?? row.before)?.seriesId || (row.after ?? row.before)?.previousId
            ),
            reordered:
              !!row.before && !!row.after && !same(row.before.position, row.after.position),
            ...(row.kind === "event" && {
              timeZones: [row.before?.timezone, row.after?.timezone].filter(
                (zone) => typeof zone === "string",
              ),
            }),
            fields: shownFields(row).map((field) => {
              let [old, now] = [row.before?.[field], row.after?.[field]];
              // Of an object by keys, only those that the change touched.
              if (keyedFields.has(field)) {
                const touched = differingKeys(old, now);
                [old, now] = [onKeys(old, touched), onKeys(now, touched)];
              }
              const from = show(row.kind, field, old);
              const to = show(row.kind, field, now);
              const cut = from.truncated || to.truncated;
              return {
                field,
                before: from.value,
                after: to.value,
                ...(cut ? { truncated: true as const } : {}),
              };
            }),
          };
        };

        const entries = page.map(({ changeId }): HistoryEntry => {
          const items = changes.get(changeId)!;
          const first = items[0]!;
          const source = first.undo_of ? original.get(first.undo_of) : undefined;
          return {
            changeId,
            actor: first.actor,
            tokenId: first.token_id,
            tokenName: nameOf(first.token_id),
            createdAt: new Date(first.created_at),
            undoOf: source ?? null,
            ...(source && {
              origin: rootRows
                .filter((row) => row.change_id === roots.get(source.changeId))
                .map((row) => ({
                  kind: row.entity_type,
                  id: row.entity_id,
                  action: row.action,
                  subtask: !!(row.after ?? row.before)?.parentId,
                })),
            }),
            undoneBy: undone.get(changeId) ?? null,
            undo: undoState(items),
            items: items.map(toItem),
            totalItems: first.total,
          };
        });
        const nextBefore = found.length > page.length ? page.at(-1)!.seq : null;
        return ok({ entries, nextBefore });
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}

/** An item that a change wrote, with its version before and after. */
export type ChangedVersion = { id: string; from: number; to: number };

/**
 * What one action did to versions, also of items that it changed along the way,
 * such as a parent that a subtask reopened.
 */
export async function changedVersions(
  _by: Author,
  changeId: string,
  db: Database = getDb(),
): Promise<ReadResult<ChangedVersion[]>> {
  return withoutQueryDetails(async () => {
    const rows = await db
      .select({ id: auditLog.entityId, before: auditLog.before, after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.changeId, changeId));
    return ok(
      rows.flatMap(({ id, before, after }) => {
        const from = before?.version;
        const to = after?.version;
        return typeof from === "number" && typeof to === "number" ? [{ id, from, to }] : [];
      }),
    );
  });
}

/**
 * The task lists that a change touched: the projects of its items before and
 * after it. Null stands for the Inbox.
 */
export async function changedLists(
  _by: Author,
  changeId: string,
  db: Database = getDb(),
): Promise<ReadResult<(string | null)[]>> {
  return withoutQueryDetails(async () => {
    const rows = await db
      .select({ kind: auditLog.entityType, before: auditLog.before, after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.changeId, changeId));
    const lists = rows.flatMap(({ kind, before, after }) => {
      const listOf = kindOf(kind).history?.taskList;
      return listOf ? [before, after].flatMap((item) => (item ? [listOf(item)] : [])) : [];
    });
    return ok([...new Set(lists)]);
  });
}
