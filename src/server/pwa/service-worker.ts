// The service worker. It only answers page visits that fail or hang for lack of a
// connection, with the offline page. It never stores anything that depends on a
// login. Keep this file free of path aliases and packages, because the browser
// tests import it too.
import { createHash } from "node:crypto";

import { offlineContentSecurityPolicy } from "../security-headers";

export const offlinePath = "/offline";

/**
 * How long a page visit waits for the response to start before the offline page is
 * shown, in milliseconds. A server that is switched off often does not refuse the
 * connection, and the browser's own limit leaves the app empty for minutes.
 */
export const navigationTimeout = 10_000;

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
  event.respondWith(answer(request));
});

function answer(request) {
  const offlinePage = () => caches.match(offlinePath, { cacheName });
  // The request itself keeps its manual redirect mode, so the browser follows a
  // redirect to the login as usual. Only a network failure rejects, not a 5xx.
  const network = fetch(request);
  let timer;
  // Only until the response starts: its body may take as long as it needs.
  const tooLate = new Promise((resolve) => {
    timer = setTimeout(resolve, navigationTimeout);
  }).then(async () => (await offlinePage()) ?? network);
  return Promise.race([network, tooLate])
    .catch(async () => (await offlinePage()) ?? Response.error())
    .finally(() => clearTimeout(timer));
}
`;

/**
 * The script for `/sw.js`. Its version changes with the offline page or the worker.
 * Only the tests pass another `timeout`.
 */
export function serviceWorkerScript(offlinePage: string, timeout = navigationTimeout): string {
  const settings = `const offlinePath = "${offlinePath}";
const navigationTimeout = ${timeout};
`;
  const version = createHash("sha256")
    .update(settings)
    .update(worker)
    .update(offlinePage)
    // The cached page keeps its headers, so a new policy is a new version too.
    .update(offlineContentSecurityPolicy(offlinePage))
    .digest("hex")
    .slice(0, 16);
  return `const version = "${version}";
${settings}${worker}`;
}
