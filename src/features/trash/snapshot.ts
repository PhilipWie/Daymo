// The trash as the browser gets it, only on the server.
import { getLocale } from "next-intl/server";

import { eventTimeText } from "@/lib/event-time";
import { formatDateTime } from "@/lib/format";
import type { Locale } from "@/lib/locale";
import { authorOf } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import { listTrash } from "@/server/services/trash";
import { getUserTimeZone } from "@/server/services/user-settings";

import { maxPages, pageSize, type TrashSnapshot } from "./types";

export async function readTrashSnapshot(session: Session, pages: number): Promise<TrashSnapshot> {
  const locale = (await getLocale()) as Locale;
  const timeZone = await getUserTimeZone(session);
  // Before the read, so that a later stamp never has older data.
  const readAt = Date.now();
  const result = await listTrash(authorOf(session), { limit: pages * pageSize });
  if (result.status !== "ok") throw new Error(`The trash could not be listed: ${result.status}`);
  const { entries, hasMore, total, mark, all } = result.value;
  return {
    readAt,
    pages,
    entries: entries.map(({ when, ...entry }) => ({
      ...entry,
      deletedAt: entry.deletedAt.toISOString(),
      deletedLabel: formatDateTime(entry.deletedAt, { locale, timeZone }),
      whenLabel: when && eventTimeText(when, { locale, timeZone }),
    })),
    hasMore: hasMore && pages < maxPages,
    total,
    mark,
    all,
  };
}
