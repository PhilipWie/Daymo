import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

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
};

// Reads `src/i18n/request.ts`.
const withNextIntl = createNextIntlPlugin();

export default withNextIntl(nextConfig);
