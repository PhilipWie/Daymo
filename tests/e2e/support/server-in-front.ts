// A server in front of the app, so that the browser can lose the server for real.
// Unlike `context.setOffline`, this also affects the requests of a service worker.
import { once } from "node:events";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";

export async function serverInFront(target: string) {
  const server = createServer((incoming, response) => {
    // The `Host` header stays, so that the origin check of server actions passes.
    const forwarded = request(
      new URL(incoming.url!, target),
      { method: incoming.method, headers: incoming.headers },
      (received) => {
        response.writeHead(received.statusCode!, received.headers);
        received.pipe(response);
      },
    );
    forwarded.on("error", () => response.destroy());
    incoming.pipe(forwarded);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  /** Refuses all connections from now on. */
  async function stop() {
    if (!server.listening) return;
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }

  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop };
}
