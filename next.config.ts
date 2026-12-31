import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { emptyContentSecurityPolicy, securityHeaders } from "./src/server/security-headers.ts";

// Daymo does not optimise images. Leaving sharp out keeps the LGPL library
// libvips and its native binaries out of the Docker image.
const unusedImageLibraries = [
  "node_modules/sharp/**/*",
  "node_modules/@img/**/*",
  "node_modules/.pnpm/sharp@*/**/*",
  "node_modules/.pnpm/@img+*/**/*",
];

const nextConfig: NextConfig = {
  // Stop `next dev` from writing instruction blocks into AGENTS.md and CLAUDE.md.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // How much of a body Next.js keeps in memory for `proxy.ts`. Above the
    // largest limit of our routes, so that a cut body is still over it and gets 413.
    proxyClientMaxBodySize: "1mb",
  },
  // `page.fixture.tsx` files are pages for the browser tests. Only their build has them,
  // which `scripts/check-fixtures.ts` verifies for a normal build.
  pageExtensions: [
    "tsx",
    "ts",
    "jsx",
    "js",
    ...(process.env.DAYMO_E2E_FIXTURES === "1" ? ["fixture.tsx"] : []),
  ],
  // A self-contained server in `.next/standalone`. Only the Docker build sets this,
  // because `next start` does not support it.
  output: process.env.DAYMO_STANDALONE === "1" ? "standalone" : undefined,
  images: { unoptimized: true },
  poweredByHeader: false,
  // On every response, except the redirects that Next.js sends itself for a
  // trailing or a doubled slash. `proxy.ts` replaces the policy for everything
  // but the files of the build.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        ...securityHeaders,
        { key: "Content-Security-Policy", value: emptyContentSecurityPolicy },
      ],
    },
  ],
  // The development server would print the arguments of each server action,
  // here usernames.
  logging: { serverFunctions: false },
  outputFileTracingExcludes: {
    "/*": unusedImageLibraries,
    "next-server": unusedImageLibraries,
  },
};

// Reads `src/i18n/request.ts`.
const withNextIntl = createNextIntlPlugin();

export default withNextIntl(nextConfig);
