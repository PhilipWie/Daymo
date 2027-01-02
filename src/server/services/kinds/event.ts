// Events, which became tasks. Their table and history stay: the history shows
// what was done to them, and deleting a converted task for good removes them too.
import { eventCompletions, eventExceptions, events } from "../../db/schema";

import { isAnyOf, selectEvents, type Reader } from "../queries";

import type { KindDescription } from "./kind";

export const eventKind = {
  table: events,
  load: (read: Reader, ids: string[]) => selectEvents(read, isAnyOf(events.id, ids)),
  titleField: "title",
  history: {
    hidden: ["calendarId", "externalId", "externalEtag"],
    defaults: { allDay: false },
  },
  links: [
    { table: eventExceptions, column: eventExceptions.eventId },
    { table: eventCompletions, column: eventCompletions.eventId },
  ],
} satisfies KindDescription;
