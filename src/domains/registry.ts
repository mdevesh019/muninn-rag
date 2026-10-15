import type { DomainConfig } from "@/core/domain";

import { secDomain } from "./sec-10k";

// The only place app code picks a domain (PLAN.md §2).
export const registry: Record<string, DomainConfig> = {
  "sec-10k": secDomain,
};
