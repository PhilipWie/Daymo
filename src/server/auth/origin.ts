/**
 * Whether a request comes from a page of this app. Route handlers that change
 * something check this, as Next.js does itself for server actions: the session
 * cookie is also sent by other sites below the same domain, such as other
 * machines of the tailnet.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  // The one that the browser used, also behind a proxy such as `tailscale serve`.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  return URL.canParse(origin) && new URL(origin).host === host;
}
