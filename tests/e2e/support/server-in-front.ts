// A server in front of the app, for what the browser has to see for real: a server
// that cannot be reached, one that answers with an error, and one with a new version.
// Unlike `context.setOffline`, this also affects the requests of a service worker.
import { once } from "node:events";
import { createServer, request, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { madeUpHeader } from "./test";

type Answer =
  /** Takes the request and never answers. */
  | "hang"
  | {
      status: number;
      type: string;
      body: string;
      location?: string;
      /** Milliseconds until the response starts, and from then until the body. */
      delay?: number;
      bodyDelay?: number;
    };

export async function serverInFront(target: string) {
  /** Paths that are answered here instead of by the app. `*` stands for every page. */
  const answers = new Map<string, Answer>();

  function reply(response: ServerResponse, answer: Answer) {
    if (answer === "hang") return;
    const { status, type, body, location, delay = 0, bodyDelay = 0 } = answer;
    setTimeout(() => {
      response.writeHead(status, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        [madeUpHeader]: "1",
        ...(location && { Location: location }),
      });
      response.flushHeaders();
      setTimeout(() => response.end(body), bodyDelay);
    }, delay);
  }

  const server = createServer((incoming, response) => {
    const path = new URL(incoming.url!, target).pathname;
    const isPage = incoming.headers["sec-fetch-mode"] === "navigate";
    const answer = answers.get(path) ?? (isPage ? answers.get("*") : undefined);
    if (answer) return reply(response, answer);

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

  async function start(port = 0) {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    return (server.address() as AddressInfo).port;
  }
  const port = await start();

  /** Refuses all connections until `start`. */
  async function stop() {
    if (!server.listening) return;
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }

  return { url: `http://127.0.0.1:${port}`, answers, stop, start: () => start(port) };
}
