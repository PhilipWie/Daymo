// The built-in chat. The browser sends the chat so far, and the answer is a
// stream of events, one JSON object per line. Nothing of it is stored.
import { assistantLimits, chatRequestSchema } from "@/lib/assistant";
import { answerChat } from "@/server/assistant/endpoint";
import { protectedRoute } from "@/server/auth/protected";
import { readChange } from "@/server/change-route";

export const POST = protectedRoute(async (session, request: Request) => {
  const { body, refused } = await readChange(request, chatRequestSchema, assistantLimits.body);
  if (refused) return refused;
  return answerChat(session, body, request.signal);
});
