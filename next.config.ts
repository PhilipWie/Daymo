import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  // Stop `next dev` from writing instruction blocks into AGENTS.md and CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

// Reads `src/i18n/request.ts`.
const withNextIntl = createNextIntlPlugin();

export default withNextIntl(nextConfig);
