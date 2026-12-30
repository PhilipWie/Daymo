import { offlinePage } from "@/server/pwa/offline-page";

// Not prerendered, so that Next.js keeps the header below.
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(offlinePage, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" },
  });
}
