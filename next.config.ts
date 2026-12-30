import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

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
  experimental: { agentUpgrade: false },
  // `page.fixture.tsx` files are pages for the browser tests. Only their build has them,
  // which `scripts/check-fixtures.ts` verifies for a normal build.
  pageExtensions: [
    "tsx",
    "ts",
    "jsx",
    "js",
    ...(process.env.DAYMO_E2E_FIXTURES === "1" ? ["fixture.tsx"] : []),
  ],
  // A self-contained server in `.next/standalone`, used by the Docker image.
  output: "standalone",
  images: { unoptimized: true },
  outputFileTracingExcludes: {
    "/*": unusedImageLibraries,
    "next-server": unusedImageLibraries,
  },
};

// Reads `src/i18n/request.ts`.
const withNextIntl = createNextIntlPlugin();

export default withNextIntl(nextConfig);
