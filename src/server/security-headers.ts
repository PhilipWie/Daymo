// The security headers of every response. `next.config.ts` sends the fixed ones
// and a policy that allows nothing, `proxy.ts` replaces that policy with the one
// of the requested page. `next.config.ts` imports this file, so keep it free of
// path aliases and of dependencies.
//
// No `Strict-Transport-Security` and no `upgrade-insecure-requests`: the app
// itself only speaks plain HTTP, locally on http://127.0.0.1. HTTPS comes from
// `tailscale serve` in front of it.
import { createHash } from "node:crypto";

export const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // For browsers that do not know `frame-ancestors`.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: [
      "accelerometer",
      "camera",
      "display-capture",
      "geolocation",
      "gyroscope",
      "magnetometer",
      "microphone",
      "midi",
      "payment",
      "usb",
    ]
      .map((feature) => `${feature}=()`)
      .join(", "),
  },
];

const nothingElse = ["base-uri 'none'", "frame-ancestors 'none'"];

/** For what is not a page, such as the files of the build. */
export const emptyContentSecurityPolicy = [
  "default-src 'none'",
  "form-action 'none'",
  ...nothingElse,
].join("; ");

/**
 * The policy of the app. Only scripts with the nonce of this request run, and the
 * scripts that those load. Next.js reads the nonce from the request and adds it
 * to its own scripts.
 */
export function contentSecurityPolicy(nonce: string, development: boolean): string {
  // The development server needs `eval` for the stack traces of React, and adds
  // style elements for hot reload and its error overlay. A build needs neither:
  // the styles of the app come from its CSS files, and ESLint forbids `style`
  // attributes. Only the built-in error page of Next.js has inline styles. It is
  // served when even the app's own error page cannot be rendered, and the policy
  // leaves it unstyled.
  const script = `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`;
  return [
    "default-src 'self'",
    development ? `${script} 'unsafe-eval'` : script,
    development ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "form-action 'self'",
    ...nothingElse,
  ].join("; ");
}

/**
 * The policy of the offline page. The service worker stores the page with its
 * headers, so a nonce would be of no use. Instead, only the inline script and
 * style that the page was built with are allowed, by their hashes.
 */
export function offlineContentSecurityPolicy(page: string): string {
  const hashes = (element: "script" | "style") =>
    [...page.matchAll(new RegExp(`<${element}>([\\s\\S]*?)</${element}>`, "g"))]
      .map(([, content]) => `'sha256-${createHash("sha256").update(content!).digest("base64")}'`)
      .join(" ") || "'none'";

  return [
    "default-src 'none'",
    `script-src ${hashes("script")}`,
    `style-src ${hashes("style")}`,
    "form-action 'none'",
    ...nothingElse,
  ].join("; ");
}
