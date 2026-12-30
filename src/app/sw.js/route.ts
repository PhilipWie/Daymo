import { offlinePage } from "@/server/pwa/offline-page";
import { serviceWorkerScript } from "@/server/pwa/service-worker";

// Not prerendered, so that Next.js keeps the header below.
export const dynamic = "force-dynamic";

const script = serviceWorkerScript(offlinePage);

export function GET() {
  return new Response(script, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      // Never from an HTTP cache, so that an update reaches the browser at once.
      "Cache-Control": "no-cache, no-store, must-revalidate",
    },
  });
}
