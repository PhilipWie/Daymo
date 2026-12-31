const BASE = "http://daymo.invalid";
// Backslashes count as slashes in browsers, and they drop tabs and line breaks.
const unsafe = /^\/\/|[\\\u0000-\u001f\u007f]/;

/** Whether the path stays unsafe or harmless however often it is decoded. */
function isLocal(pathname: string): boolean {
  let current = pathname;
  for (let round = 0; round < 5; round++) {
    if (!current.startsWith("/") || unsafe.test(current)) return false;
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return false;
    }
    if (decoded === current) return true;
    current = decoded;
  }
  return false;
}

/**
 * Where to go after the login: `value` if it is a path on this site, and the
 * start page otherwise.
 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) return "/";
  if (!value.startsWith("/") || unsafe.test(value)) return "/";

  const url = new URL(value, BASE);
  // Checked after parsing too: `/.//host` becomes `//host`.
  if (url.origin !== BASE || !isLocal(url.pathname)) return "/";
  // Neither is a place to be after a login.
  if (url.pathname === "/login" || url.pathname === "/logout") return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}

export function loginPath(next: string | null | undefined): string {
  const path = safeNextPath(next);
  return path === "/" ? "/login" : `/login?next=${encodeURIComponent(path)}`;
}
