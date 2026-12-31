// The content of `/tasks/inbox`, and of `/tasks` until all tasks have a page of
// their own. Each of the two pages checks the session.
import { requireSession } from "@/server/auth/session";
import { getUserTimeZone } from "@/server/services/user-settings";

import { readSnapshot } from "./snapshot";
import { inbox } from "./types";
import { InboxView } from "./views";

export async function InboxPage({
  session,
}: {
  session: Awaited<ReturnType<typeof requireSession>>;
}) {
  return (
    <InboxView
      snapshot={await readSnapshot([inbox])}
      timeZone={await getUserTimeZone(session)}
      now={new Date().getTime()}
    />
  );
}
