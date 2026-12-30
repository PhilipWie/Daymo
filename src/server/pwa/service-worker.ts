// The service worker. It only answers page visits that fail for lack of a
// connection, with the offline page. It never stores anything that depends on a
// login. Keep this file free of dependencies, the browser tests import it too.
import { createHash } from "node:crypto";

export const offlinePath = "/offline";

const worker = `
const cacheName = "daymo-offline-" + version;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const response = await fetch(offlinePath, { cache: "reload" });
      // Never anything but the offline page itself, such as a login page.
      if (!response.ok || response.redirected) throw new Error("No offline page");
      await (await caches.open(cacheName)).put(offlinePath, response);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("daymo-") && name !== cacheName) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.mode !== "navigate" || request.method !== "GET") return;
  // The request itself keeps its manual redirect mode, so the browser follows a
  // redirect to the login as usual. Only a network failure rejects, not a 5xx.
  event.respondWith(
    fetch(request).catch(
      async () => (await caches.match(offlinePath, { cacheName })) ?? Response.error(),
    ),
  );
});
`;

/** The script for `/sw.js`. Its version changes with the offline page or the worker. */
export function serviceWorkerScript(offlinePage: string): string {
  const version = createHash("sha256")
    .update(worker)
    .update(offlinePage)
    .digest("hex")
    .slice(0, 16);
  return `const version = "${version}";
const offlinePath = "${offlinePath}";
${worker}`;
}
