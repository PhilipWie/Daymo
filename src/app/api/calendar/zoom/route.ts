// Remembers the size of the calendar on this device. A route, so that nothing is
// rendered again and an ended session does not lead away from the page.
import { z } from "zod";

import { zoomCookieName, zoomSchema } from "@/features/calendar/zoom";
import { protectedRoute } from "@/server/auth/protected";
import { json, readChange } from "@/server/change-route";
import { setPreferenceCookie } from "@/server/preference-cookie";

const bodySchema = z.strictObject({ zoom: zoomSchema });

export const POST = protectedRoute(async (_session, request: Request) => {
  const { body, refused } = await readChange(request, bodySchema);
  if (refused) return refused;
  await setPreferenceCookie(zoomCookieName, String(body.zoom));
  return json({ zoom: body.zoom });
});
