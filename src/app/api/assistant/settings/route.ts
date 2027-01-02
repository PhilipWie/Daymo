// The settings of the built-in chat. No answer holds the key.
import { settingsRequestSchema } from "@/lib/assistant";
import { changeSettings, readSettings } from "@/server/assistant/endpoint";
import { protectedRoute } from "@/server/auth/protected";
import { readChange } from "@/server/change-route";

export const GET = protectedRoute(async (session) => readSettings(session));

export const POST = protectedRoute(async (session, request: Request) => {
  const { body, refused } = await readChange(request, settingsRequestSchema);
  if (refused) return refused;
  return changeSettings(session, body);
});
