// The calendar of the browser, to read it again and to change its events. A
// route for the same reason as `/api/tasks`, and as thin an adapter.
import { z } from "zod";

import { listedView, readCalendarSnapshot } from "@/features/calendar/snapshot";
import { toEventView, type EventReply, type EventResult } from "@/features/calendar/types";
import { listDueTasksSchema } from "@/lib/event-input";
import { authorOf, type Author } from "@/server/services/actor";
import type { Session } from "@/server/services/auth";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import * as events from "@/server/services/events";
import { changedVersions } from "@/server/services/history";
import { inKnownZones, occurrenceOf } from "@/server/services/series";
import { readTimeZone } from "@/server/services/user-settings";

/** The range on screen, to send back with the answer. */
const range = listDueTasksSchema;
const id = z.string().max(100);

const bodySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create"),
    // Without an ID, sending it again would create a second event.
    input: z.looseObject({ id }),
    range,
  }),
  z.strictObject({
    type: z.enum(["update", "trash"]),
    id,
    // Without a version, a change of another device would be overwritten.
    input: z.looseObject({ expectedVersion: z.int().min(1) }),
    range,
  }),
  z.strictObject({
    type: z.enum(["complete", "reopen"]),
    id,
    input: z.strictObject({ expectedVersion: z.int().min(1) }),
    range,
  }),
  z.strictObject({
    type: z.literal("updateOccurrence"),
    id,
    date: id,
    input: z.looseObject({ expectedVersion: z.int().min(1) }),
    range,
  }),
  z.strictObject({
    type: z.enum([
      "cancelOccurrence",
      "resetOccurrence",
      "completeOccurrence",
      "reopenOccurrence",
    ]),
    id,
    date: id,
    input: z.strictObject({ expectedVersion: z.int().min(1) }),
    range,
  }),
]);

function write(by: Author, body: z.output<typeof bodySchema>) {
  switch (body.type) {
    case "create":
      return events.createEvent(by, body.input);
    case "update":
      return events.updateEvent(by, body.id, body.input);
    case "trash":
      return events.trashEvent(by, body.id, body.input);
    case "complete":
      return events.completeEvent(by, body.id, body.input);
    case "reopen":
      return events.reopenEvent(by, body.id, body.input);
    case "updateOccurrence":
      return events.updateOccurrence(by, body.id, body.date, body.input);
    case "cancelOccurrence":
      return events.cancelOccurrence(by, body.id, body.date, body.input);
    case "resetOccurrence":
      return events.resetOccurrence(by, body.id, body.date, body.input);
    case "completeOccurrence":
      return events.completeOccurrence(by, body.id, body.date, body.input);
    case "reopenOccurrence":
      return events.reopenOccurrence(by, body.id, body.date, body.input);
  }
}

async function answer(session: Session, body: z.output<typeof bodySchema>): Promise<EventResult> {
  const by = authorOf(session);
  const result = await write(by, body);
  switch (result.status) {
    case "ok": {
      const { changeId } = result;
      // Without them the page only expects older versions, and asks the user.
      const versions = changeId
        ? await changedVersions(by, changeId).catch(() => undefined)
        : undefined;
      return {
        status: "ok",
        item: toEventView(result.value),
        changed: changeId !== null,
        changeId,
        versions: versions?.status === "ok" ? versions.value : [],
      };
    }
    case "conflict": {
      const current = toEventView(result.current);
      if (!("date" in body)) return { status: "conflict", current };
      const zone = await readTimeZone(by);
      const found = occurrenceOf(inKnownZones(result.current, zone), body.date);
      return { status: "conflict", current, occurrence: found && listedView(found) };
    }
    case "invalid": {
      const { reason, fields = [], dates, problem } = result;
      return { status: "invalid", reason, fields, dates, problem };
    }
    default:
      return { status: "not_found" };
  }
}

export const GET = protectedRoute(async (session, request: Request) => {
  const params = new URL(request.url).searchParams;
  // A repeated value is refused, not guessed.
  const one = (name: string) => {
    const values = params.getAll(name);
    return values.length === 1 ? values[0] : undefined;
  };
  const range = listDueTasksSchema.safeParse({ from: one("from"), to: one("to") });
  if (!range.success) return json({ error: "invalid" }, 400);
  return json(await readCalendarSnapshot(session, range.data));
});

export const POST = protectedRoute(async (session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  const result = await answer(session, body);
  // The change is made. If the range cannot be read now, the answer still says so.
  const snapshot = await readCalendarSnapshot(session, body.range).catch(() => undefined);
  return json({ result, snapshot } satisfies EventReply);
});
