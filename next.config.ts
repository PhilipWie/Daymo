import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Stop `next dev` from writing instruction blocks into AGENTS.md and CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
