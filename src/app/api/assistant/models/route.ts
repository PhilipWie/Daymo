// The models that the built-in chat can use, read when the choice is opened.
import { readModels } from "@/server/assistant/endpoint";
import { protectedRoute } from "@/server/auth/protected";

export const GET = protectedRoute(async (session, request: Request) =>
  readModels(session, request.signal),
);
