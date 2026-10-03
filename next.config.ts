import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // CLAUDE.md is hand-maintained; stop `next dev` from appending its own agent block.
  agentRules: false,
};

export default nextConfig;
